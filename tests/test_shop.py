"""仅对专用空库和本机回环运行，启动独立的测试服务。"""
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import subprocess
import re
import unittest


PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="


class ShopTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        jar = Path(__file__).resolve().parents[1] / "backend-java/target/shop-backend-0.1.0.jar"
        cls.password = secrets.token_hex(16)
        salt = secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac("sha256", cls.password.encode(), salt, 600000)
        config = {"EC2_MODE": "test", "EC2_ADMIN_HASH": salt.hex() + ":" + digest.hex(),
                  "EC2_SHOP_DB_PASSWORD": os.environ["EC2_SHOP_DB_PASSWORD"]}
        config["EC2_AGENT_SCRIPT"] = str(jar.parents[2] / "ai-python/agent.py")
        config["EC2_PYTHON"] = __import__("sys").executable
        java = Path(os.environ["JAVA_HOME"]) / "bin/java"
        options = ["-Dshop.test.ttl=0"] if os.getenv("EXPIRE_TEST") else []
        if port := os.getenv("EC2_TEST_DB_PORT"):
            options.append("-Dshop.test.dbPort="+str(int(port)))
        process = subprocess.Popen([str(java), *options, "-jar", str(jar), "--server.port=0"],
                                   env={**{k: os.environ[k] for k in ("SystemRoot", "TEMP", "PATH")
                                           if k in os.environ}, **config},
                                   cwd=jar.parent, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   text=True, errors="replace")
        cls.addClassCleanup(process.stdout.close)
        cls.addClassCleanup(process.wait, 10)
        cls.addClassCleanup(process.terminate)

        for line in process.stdout:
            match = re.search(r"Tomcat started on port (\d+)", line)
            if match:
                cls.port = int(match[1])
                return
            if "Caused by:" in line or "ERROR" in line:
                print(line.strip().replace(config["EC2_SHOP_DB_PASSWORD"], "***")[:250])
        raise RuntimeError("测试服务未启动")

    def call(self, method, path="/api/admin/session", body=None, cookie="", **headers):
        client = http.client.HTTPConnection("127.0.0.1", self.port, timeout=12)
        try:
            client.request(method, path, None if body is None else json.dumps(body),
                           {"Origin": f"http://127.0.0.1:{self.port}", "Cookie": cookie,
                            "Content-Type": "application/json", "X-Shop-Request": "1", **headers})
            response = client.getresponse()
            data = response.read()
            return response.status, response.getheader("Set-Cookie", ""), data
        finally:
            client.close()

    def login(self, cookie=""):
        status, new, _ = self.call("POST", body={"username": "admin", "password": self.password}, cookie=cookie)
        self.assertEqual(status, 200)
        self.assertIn("HttpOnly", new)
        self.assertIn("SameSite=Strict", new)
        return new.split(";")[0]

    def test_access(self):
        self.assertEqual(self.call("GET", "/")[0], 200)
        self.assertEqual(self.call("GET", "/api/admin/products")[0], 401)
        for headers in [{"Forwarded": "for=127.0.0.1"}, {"X-Forwarded-For": "127.0.0.1"},
                        {"Host": "example.invalid"}, {"Origin": "null"}, {"X-Shop-Request": ""}]:
            self.assertEqual(self.call("POST", body={"username": "admin", "password": self.password}, **headers)[0], 403)

    def test_buyer_cart(self):
        from concurrent.futures import ThreadPoolExecutor
        base = "/api/buyer"
        cart = base + "/cart"
        login = base + "/sessions"
        admin = self.login()
        self.assertEqual(self.call("GET", cart, cookie=admin)[0], 401)

        def register():
            info = {"handle": secrets.token_hex(8), "password": secrets.token_hex(10)}
            self.assertEqual(self.call("POST", base + "/accounts", info)[0], 201)
            self.assertEqual(self.call("POST", base + "/accounts", info)[0], 409)
            bad = dict(info, password=secrets.token_hex(10))
            self.assertEqual(self.call("POST", login, bad)[0], 401)
            status, cookie, _ = self.call("POST", login, info)
            self.assertEqual(status, 200)
            self.assertIn("HttpOnly", cookie)
            self.assertIn("SameSite=Strict", cookie)
            return cookie.split(";")[0]

        a, b = register(), register()
        import uuid
        addresses = base + "/addresses"
        example = dict(recipient="Sample Buyer", street="1 Test St", city="Demo",
                       state="MA", zip="01234-6789", country="US")
        for owner, other in ((a, b), (b, a)):
            route = addresses + "/" + str(uuid.uuid4())
            for invalid in [dict(state="XX"), dict(country="CA"), dict(zip="1234"), dict(city=" ")]:
                self.assertEqual(self.call("PUT", route, example | invalid, owner)[0], 400)
            for _ in range(2):
                self.assertEqual(self.call("PUT", route, example, owner)[0], 200)
            self.assertEqual(len(json.loads(self.call("GET", addresses, cookie=owner)[2])), 1)
            self.assertEqual(self.call("GET", route, cookie=other)[0], 404)
            self.assertEqual(self.call("GET", route, cookie=admin)[0], 401)
            self.assertEqual(json.loads(self.call("GET", route, cookie=owner)[2])["zip"], "01234-6789")
        self.assertEqual(self.call("GET", "/api/admin/products/1", cookie=a)[0], 401)
        sku = secrets.token_hex(8).upper()
        product = "/api/admin/products"
        draft = dict(sourceKey=sku, generationKey="cart", baseVersion=0, currency="USD",
                     title=sku, description="Test", image=PNG,
                     variants=[dict(sku=sku, label="S", price="9.95", stock=3)])
        pid = json.loads(self.call("POST", product, draft, admin)[2])["id"]
        item = cart + "/items/" + sku

        def put(cookie, version, quantity):
            return self.call("PUT", item, dict(version=version, quantity=quantity), cookie)

        def get(cookie):
            result = self.call("GET", cart + "?buyerId=1", cookie=cookie)
            self.assertEqual(result[0], 200)
            return json.loads(result[2])

        def transition(action):
            path = f"{product}/{pid}/{action}"
            self.assertEqual(self.call("POST", path, {"version": 1}, admin)[0], 200)

        self.assertEqual(put(a, 0, 1)[0], 404)
        transition("approve")
        transition("publish")
        self.assertEqual(put(a, 0, 100)[0], 400)
        self.assertEqual(put(a, 0, 4)[0], 409)
        with ThreadPoolExecutor(max_workers=2) as executor:
            statuses = list(executor.map(lambda n: put(a, 0, n)[0], [1, 2]))
        self.assertEqual(sorted(statuses), [200, 409])
        quantity = get(a)["items"][0]["quantity"]
        self.assertEqual(json.loads(put(a, 1, quantity)[2])["version"], 1)
        self.assertEqual(get(b), {"version": 0, "items": []})
        self.assertEqual(put(b, 0, 3)[0], 200)
        self.assertEqual(get(a)["items"][0]["quantity"], quantity)
        self.assertEqual(put(a, 1, 0)[0], 200)
        self.assertEqual(get(b)["items"][0]["quantity"], 3)
        transition("withdraw")
        self.assertEqual(get(b)["items"][0]["available"], 0)
        self.assertEqual(put(b, 1, 0)[0], 200)
        for cookie in a, b:
            self.assertEqual(self.call("DELETE", login + "/current", cookie=cookie)[0], 200)
            self.assertEqual(self.call("GET", cart, cookie=cookie)[0], 401)

    def test_catalog(self):
        import base64
        from concurrent.futures import ThreadPoolExecutor
        key = secrets.token_hex(8).upper()
        cookie = self.login()
        path = "/api/admin/products"
        png = PNG
        sku = {"sku": key, "label": "One", "price": "10.15", "stock": 1}
        draft = dict(sourceKey=key, generationKey="first", baseVersion=0, currency="USD",
                     title=key, description="Test", image=png, variants=[sku])

        def post(data, suffix=""):
            return self.call("POST", path + suffix, data, cookie)

        self.assertEqual(self.call("POST", path, draft)[0], 401)
        for patch in [dict(variants=[sku, sku]), dict(image=png[:40]), dict(image=None), dict(currency="GBP"),
                      dict(variants=[dict(sku, stock=None)]),
                      dict(variants=[dict(sku, stock=1.5)]), dict(variants=[dict(sku, stock=-1)]),
                      dict(variants=[dict(sku, price="0.001")]), dict(variants=[dict(sku, price="0")])]:
            with self.subTest(invalid=patch):
                self.assertEqual(post(draft | patch)[0], 400)
        result = post(draft)
        index = json.loads(self.call("GET", path, cookie=cookie)[2])
        self.assertEqual(index["currency"], "USD")
        self.assertEqual(index["items"][0]["title"], key)
        preview = self.call("GET", path + "/" + str(index["items"][0]["id"]), cookie=cookie)
        self.assertEqual(json.loads(preview[2])["variants"][0]["stockVersion"], 1)
        self.assertEqual(result[0], 200, result[2])
        self.assertEqual(post(draft)[2], result[2])
        self.assertEqual(post(dict(draft, title="Other"))[0], 409)
        self.assertEqual(post(dict(draft, sourceKey=key+"X"))[0], 409)
        pid = str(json.loads(result[2])["id"])
        public = "/api/store/products/" + pid
        page = "/shop/products/" + pid
        self.assertEqual(self.call("GET", page)[0], 404)

        def action(name, version=1):
            return post({"version": version}, "/" + pid + "/" + name)[0]

        self.assertEqual(self.call("GET", public)[0], 404)
        self.assertEqual(action("publish"), 409)
        self.assertEqual(action("approve"), 200)
        stock_path = path + "/" + pid + "/stock/" + key
        update = {"stockVersion": 1, "onHand": 0}
        self.assertEqual(self.call("PUT", stock_path, {"stockVersion": 1}, cookie)[0], 400)
        self.assertEqual(self.call("PUT", stock_path, update, cookie)[0], 200)
        self.assertEqual(self.call("PUT", stock_path, update, cookie)[0], 409)
        self.assertEqual(action("publish"), 409)
        self.assertEqual(self.call("PUT", stock_path, {"stockVersion": 2, "onHand": 1}, cookie)[0], 200)
        with ThreadPoolExecutor(max_workers=3) as executor:
            self.assertEqual(list(executor.map(action, ["publish"]*3)), [200]*3)
        view = json.loads(self.call("GET", public)[2])
        self.assertEqual(view["variants"][0]["priceMinor"], 1015)
        self.assertNotIn("onHand", view["variants"][0])
        self.assertEqual(base64.b64decode(view["image"]), base64.b64decode(png))
        self.assertEqual(self.call("GET", public + "/image")[2], base64.b64decode(png))
        search = "/api/store/products?q=" + key
        self.assertEqual(len(json.loads(self.call("GET", search)[2])), 1)
        revision = dict(draft, generationKey="second", baseVersion=1, title="Second & <test>",
                        description='Sample "quoted" & <demo>')
        self.assertEqual(post(revision)[0], 200)
        self.assertIn(f"<title>{key}</title>".encode(), self.call("GET", page)[2])
        self.assertEqual(json.loads(self.call("GET", public)[2])["title"], key)
        self.assertEqual(action("approve", 2), 200)
        self.assertEqual(action("publish", 2), 200)
        html = self.call("GET", page)[2]
        self.assertIn(b"<title>Second &amp; &lt;test&gt;</title>", html)
        self.assertIn(b'content="Sample &quot;quoted&quot; &amp; &lt;demo&gt;"', html)
        self.assertEqual(action("withdraw"), 409)
        self.assertEqual(action("withdraw", 2), 200)
        self.assertEqual(self.call("GET", page)[0], 404)
        self.assertEqual(action("publish", 2), 409)
        self.assertEqual(self.call("GET", public)[0], 404)
        self.assertEqual(self.call("GET", public + "/image")[0], 404)
        self.assertEqual(json.loads(self.call("GET", search)[2]), [])

    def test_copy(self):
        import uuid
        cookie = self.login()
        path = "/api/admin/copy"
        key = str(uuid.uuid4())
        body = dict(id=key, pid="sample-lamp", live=False)
        self.assertEqual(self.call("POST", path, body)[0], 401)

        def post(suffix, data, expected=200):
            code, _, raw = self.call("POST", path+suffix, data, cookie)
            self.assertEqual(code, expected, raw[:120])
            return json.loads(raw) if code == 200 else None

        original = post("", body)
        self.assertEqual(original["state"], "PENDING", original.get("report"))
        self.assertEqual(post("", body)["id"], key)
        post("", dict(body,pid="other"), 400)
        post("", dict(body,pid="other",maxUsd="20"), 400)
        post("", dict(body,live=True), 409)
        variant = dict(sku=secrets.token_hex(8).upper(), label="White", price="10", stock=2)
        handoff = dict(baseVersion=original["baseVersion"], image=PNG, variants=[variant])
        post("/"+key+"/draft", handoff, 409)
        post("/"+key+"/review", dict(approve=False, reason="Start with USB power"))
        post("/"+key+"/review", dict(approve=True), 409)
        child = str(uuid.uuid4())
        revision = post("", dict(body,id=child,parent=key))
        self.assertEqual(revision["parent"], key)
        self.assertEqual(revision["report"]["result"]["sha256"], original["report"]["result"]["sha256"])
        self.assertNotEqual(revision["report"]["result"]["content"],original["report"]["result"]["content"])
        post("/"+child+"/review", dict(approve=True))
        draft = post("/"+child+"/draft", handoff)
        self.assertEqual(post("/"+child+"/draft", handoff), draft)
        self.assertEqual(self.call("GET", "/api/store/products/"+str(draft["id"]))[0], 404)

    def test_orders(self):
        import uuid
        from concurrent.futures import ThreadPoolExecutor
        admin = self.login()
        base = "/api/buyer"
        route = base + "/orders"
        catalog = "/api/admin/products"
        sku = secrets.token_hex(8).upper()
        draft = dict(sourceKey=sku, generationKey="one", baseVersion=0, currency="USD",
                     title=sku, description="Test", image=PNG,
                     variants=[dict(sku=sku, label="Red", price="12.25", stock=1)])
        pid = json.loads(self.call("POST", catalog, draft, admin)[2])["id"]
        product = f"{catalog}/{pid}"

        def change(action):
            self.assertEqual(self.call("POST", product+"/"+action, {"version": 1}, admin)[0], 200)

        def stock():
            v = json.loads(self.call("GET", product, cookie=admin)[2])["variants"][0]
            return v["onHand"], v["reserved"]

        change("approve")
        change("publish")
        self.addCleanup(change, "withdraw")

        def prepare():
            info = dict(handle=secrets.token_hex(8), password=secrets.token_hex(10))
            self.assertEqual(self.call("POST", base+"/accounts", info)[0], 201)
            cookie = self.call("POST", base+"/sessions", info)[1].split(";")[0]
            self.addCleanup(self.call, "DELETE", base+"/sessions/current", None, cookie)
            addr = str(uuid.uuid4())
            address = dict(recipient="Demo", street="1 Test", city="Sample", state="NY", zip="10001", country="US")
            self.assertEqual(self.call("PUT", base+"/addresses/"+addr, address, cookie)[0], 200)
            cart = base+"/cart/items/"+sku
            self.assertEqual(self.call("PUT", cart, dict(version=0, quantity=1), cookie)[0], 200)
            body = dict(addressId=addr, version=1, requestKey=str(uuid.uuid4()))
            response = self.call("POST", base+"/quote", body, cookie)
            self.assertEqual(response[0], 200)
            quote = json.loads(response[2])
            self.assertEqual(quote["totalMinor"], 1725)
            return cookie, body | {"quote": quote["quote"]}

        a, first = prepare()
        self.assertEqual(self.call("POST", route, first | {"quote": "changed"}, a)[0], 409)
        self.assertEqual(stock(), (1, 0))
        result = self.call("POST", route, first, a)
        self.assertEqual(result[0], 200)
        order = json.loads(result[2])
        path = route + "/" + str(order["id"])
        self.assertEqual(stock(), (1, 1))
        if os.getenv("EXPIRE_TEST"):
            for _ in range(2):
                paid = self.call("POST", path+"/test-payment", cookie=a)
                self.assertEqual(json.loads(paid[2])["status"], "EXPIRED")
            self.assertEqual(stock(), (1, 0))
            return

        for _ in range(2):
            self.assertEqual(json.loads(self.call("POST", route, first, a)[2])["id"], order["id"])
        self.assertEqual(self.call("POST", route, first | {"quote": "changed"}, a)[0], 409)
        self.assertEqual(self.call("POST", route, first | {"requestKey": str(uuid.uuid4())}, a)[0], 409)
        for _ in range(2):
            self.assertEqual(self.call("POST", path+"/cancel", cookie=a)[0], 200)
        self.assertEqual(stock(), (1, 0))
        b, second = prepare()
        number = str(order["id"])
        lookup = route+"?number="+number
        self.assertEqual(json.loads(self.call("GET",lookup,cookie=b)[2]),[])
        self.assertEqual(json.loads(self.call("GET",lookup,cookie=a)[2])[0]["status"],"CANCELLED")
        self.assertEqual(self.call("GET",route+"?number=0",cookie=a)[0],400)
        detail = "/api/admin/orders/"+number
        self.assertEqual(self.call("GET",detail,cookie=a)[0],401)
        snapshot = json.loads(self.call("GET",detail,cookie=admin)[2])
        self.assertEqual(snapshot["items"],order["items"])
        self.assertEqual(snapshot["shippingMinor"],500)
        self.assertNotIn("address",snapshot)
        self.assertEqual(self.call("GET","/api/admin/orders/0",cookie=admin)[0],404)
        self.assertEqual(self.call("GET","/api/admin/orders?number=abc",cookie=admin)[0],400)
        help_path = base+"/support/orders/"
        self.assertEqual(self.call("GET",help_path+str(order["id"]),cookie=b)[0],404)
        self.assertEqual(self.call("GET",help_path+str(order["id"]))[0],401)
        item = base+"/cart/items/"+sku
        self.assertEqual(self.call("PUT", item, dict(version=2, quantity=1), a)[0], 200)
        first.update(version=3, requestKey=str(uuid.uuid4()))
        first["quote"] = json.loads(self.call("POST", base+"/quote", first, a)[2])["quote"]
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda pair: self.call("POST", route, pair[1], pair[0]), [(a, first), (b, second)]))
        self.assertEqual(sorted(r[0] for r in results), [200, 409])
        winner = 0 if results[0][0]==200 else 1
        owner, other = (a,b) if winner==0 else (b,a)
        oid = json.loads(results[winner][2])["id"]
        self.assertEqual(self.call("GET",help_path+str(oid),cookie=other)[0],404)
        self.assertEqual(self.call("POST",help_path+str(oid),{"action":"refund"},owner)[0],405)
        path = f"{route}/{oid}"
        ship = f"/api/admin/orders/{oid}/shipments"
        self.assertEqual(self.call("GET", path, cookie=other)[0], 404)
        self.assertEqual(self.call("POST", path+"/test-payment", cookie=other)[0], 404)
        self.assertEqual(self.call("POST", ship, cookie=admin)[0], 409)
        self.assertEqual(stock(), (1, 1))
        for _ in range(3):
            paid = self.call("POST", path+"/test-payment", cookie=owner)
            self.assertEqual(json.loads(paid[2])["status"], "PAID")
        self.assertEqual(stock(), (0, 0))
        self.assertEqual(self.call("POST", ship, cookie=owner)[0], 401)
        self.assertEqual(self.call("POST", ship, cookie=admin)[0], 200)
        self.assertEqual(self.call("POST", ship, cookie=admin)[0], 409)
        self.assertEqual(self.call("POST", path+"/complete", cookie=owner)[0], 200)
        final = json.loads(self.call("GET", path, cookie=owner)[2])
        self.assertEqual(final["status"], "COMPLETED")
        self.assertEqual(final["tracking"], "DEMO-"+str(oid))
        self.assertEqual(self.call("PUT", item, dict(version=1 if other==b else 3, quantity=0), other)[0], 200)

    def test_rotation_and_logout(self):
        old = self.login()
        new = self.login(old)
        self.assertNotEqual(new, old)
        self.assertFalse(json.loads(self.call("GET", cookie=old)[2])["authenticated"])
        self.assertTrue(json.loads(self.call("GET", cookie=new)[2])["authenticated"])
        for _ in range(2):
            self.assertEqual(self.call("DELETE", cookie=new)[0], 200)
        self.assertFalse(json.loads(self.call("GET", cookie=new)[2])["authenticated"])

    @unittest.skipUnless(os.getenv("SHOP_UI"), "单独启用浏览器测试")
    def test_store_ui(self):
        admin = self.login()
        key = secrets.token_hex(8).upper()
        draft = dict(sourceKey=key, generationKey="browser", baseVersion=0, currency="USD",
                     title=key, description="Sample", image=PNG,
                     variants=[dict(sku=key, label="Small", price="9.95", stock=5)])
        path = "/api/admin/products"
        pid = json.loads(self.call("POST", path, draft, admin)[2])["id"]

        def change(action):
            result = self.call("POST", f"{path}/{pid}/{action}", {"version": 1}, admin)
            self.assertEqual(result[0], 200)

        change("approve")
        change("publish")
        try:
            env = {k: os.environ[k] for k in ("SystemRoot", "TEMP", "PATH", "NODE_PATH", "CHROMIUM_PATH",
                                               "USERPROFILE", "LOCALAPPDATA") if k in os.environ}
            subprocess.run(["node", str(Path(__file__).with_name("store_ui.cjs")), str(self.port), key],
                           env=env, check=True, timeout=240)
        finally:
            change("withdraw")

    def test_z_throttle(self):
        for status in [401] * 5 + [429]:
            self.assertEqual(self.call("POST", body={"username": "admin", "password": "bad"})[0], status)


if __name__ == "__main__":
    unittest.main()
