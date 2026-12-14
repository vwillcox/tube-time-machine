FROM python:3.13-alpine
RUN adduser -D -H -u 10001 tt && mkdir /data && chown tt:tt /data && chmod 700 /data
WORKDIR /app
COPY store.py stats.py server.py manage.py login.html stats.html ./
RUN chmod a+r store.py stats.py server.py manage.py login.html stats.html && chmod a+rx manage.py && ln -s /app/manage.py /usr/local/bin/tt-user
ENV TT_DATA=/data PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER tt
VOLUME /data
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --start-interval=1s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/auth/health', timeout=3)"
CMD ["python", "server.py"]
