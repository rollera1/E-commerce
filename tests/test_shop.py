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


class ShopTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        jar = Path(__file__).resolve().parents[1] / "backend-java/target/shop-backend-0.1.0.jar"
        cls.password = secrets.token_hex(16)
        salt = secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac("sha256", cls.password.encode(), salt, 600000)
        config = {"EC2_MODE": "test", "EC2_SHOP_CURRENCY": "USD", "EC2_ADMIN_HASH": salt.hex() + ":" + digest.hex(),
                  "EC2_SHOP_DB_PASSWORD": os.environ["EC2_SHOP_DB_PASSWORD"]}
        java = Path(os.environ["JAVA_HOME"]) / "bin/java"
        process = subprocess.Popen([str(java), "-jar", str(jar), "--server.port=0"],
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
        status, new, _ = self.call("POST", body={"password": self.password}, cookie=cookie)
        self.assertEqual(status, 200)
        self.assertIn("HttpOnly", new)
        self.assertIn("SameSite=Strict", new)
        return new.split(";")[0]

    def test_access(self):
        self.assertEqual(self.call("GET", "/")[0], 200)
        self.assertEqual(self.call("GET", "/api/admin/products")[0], 401)
        for headers in [{"Forwarded": "for=127.0.0.1"}, {"X-Forwarded-For": "127.0.0.1"},
                        {"Host": "example.invalid"}, {"Origin": "null"}, {"X-Shop-Request": ""}]:
            self.assertEqual(self.call("POST", body={"password": self.password}, **headers)[0], 403)

    def test_catalog(self):
        import base64
        from concurrent.futures import ThreadPoolExecutor
        key = secrets.token_hex(8).upper()
        cookie = self.login()
        path = "/api/admin/products"
        png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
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
        self.assertEqual(result[0], 200, result[2])
        self.assertEqual(post(draft)[2], result[2])
        self.assertEqual(post(dict(draft, title="Other"))[0], 409)
        self.assertEqual(post(dict(draft, sourceKey=key+"X"))[0], 409)
        pid = str(json.loads(result[2])["id"])
        public = "/api/store/products/" + pid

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
        search = "/api/store/products?q=" + key
        self.assertEqual(len(json.loads(self.call("GET", search)[2])), 1)
        revision = dict(draft, generationKey="second", baseVersion=1, title="Second")
        self.assertEqual(post(revision)[0], 200)
        self.assertEqual(json.loads(self.call("GET", public)[2])["title"], key)
        self.assertEqual(action("approve", 2), 200)
        self.assertEqual(action("publish", 2), 200)
        self.assertEqual(action("withdraw"), 409)
        self.assertEqual(action("withdraw", 2), 200)
        self.assertEqual(action("publish", 2), 409)
        self.assertEqual(self.call("GET", public)[0], 404)
        self.assertEqual(json.loads(self.call("GET", search)[2]), [])

    def test_rotation_and_logout(self):
        old = self.login()
        new = self.login(old)
        self.assertNotEqual(new, old)
        self.assertFalse(json.loads(self.call("GET", cookie=old)[2])["authenticated"])
        self.assertTrue(json.loads(self.call("GET", cookie=new)[2])["authenticated"])
        for _ in range(2):
            self.assertEqual(self.call("DELETE", cookie=new)[0], 200)
        self.assertFalse(json.loads(self.call("GET", cookie=new)[2])["authenticated"])

    def test_z_throttle(self):
        for status in [401] * 5 + [429]:
            self.assertEqual(self.call("POST", body={"password": "bad"})[0], status)


if __name__ == "__main__":
    unittest.main()
