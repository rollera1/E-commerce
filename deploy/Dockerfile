FROM storeops-python:20261216-a AS wheels
FROM public.ecr.aws/docker/library/python:3.12-slim AS python
FROM public.ecr.aws/docker/library/eclipse-temurin:25-jre
COPY --from=python /usr/local/ /usr/local/
COPY --from=wheels /usr/local/lib/python3.12/site-packages/psycopg /usr/local/lib/python3.12/site-packages/psycopg
COPY --from=wheels /usr/local/lib/python3.12/site-packages/psycopg_binary /usr/local/lib/python3.12/site-packages/psycopg_binary
COPY --from=wheels /usr/local/lib/python3.12/site-packages/psycopg_binary.libs /usr/local/lib/python3.12/site-packages/psycopg_binary.libs
COPY --from=wheels /usr/local/lib/python3.12/site-packages/typing_extensions.py /usr/local/lib/python3.12/site-packages/typing_extensions.py
COPY --from=wheels /usr/local/lib/python3.12/site-packages/psycopg-3.3.6.dist-info /usr/local/lib/python3.12/site-packages/psycopg-3.3.6.dist-info
WORKDIR /app
COPY agent/ /app/
COPY shop.jar /app/shop.jar
ENV EC2_MODE=preview EC2_AGENT_SCRIPT=/app/agent.py EC2_PYTHON=/usr/local/bin/python3
USER 1000:1000
RUN python3 -c "import ssl,psycopg;assert psycopg.__version__=='3.3.6' and psycopg.pq.__impl__=='binary'"
HEALTHCHECK --interval=30s --timeout=8s --start-period=90s CMD python3 -c "import urllib.request,json;assert json.load(urllib.request.urlopen('http://127.0.0.1:18128/api/health',timeout=6))['mode']=='preview'"
ENTRYPOINT ["sh","-ec","export EC2_ADMIN_HASH=$(cat /run/admin) EC2_PREVIEW_DB_PASSWORD=$(cat /run/mysql) EC2_WORKER_PASSWORD=$(cat /run/worker); exec java -Xmx320m -jar shop.jar --server.port=18128"]
