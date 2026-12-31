FROM python:3.13-slim
RUN pip install --no-cache-dir semgrep==1.190.0 && useradd --system --uid 10001 analyzer
WORKDIR /srv
COPY server.py ./
COPY rules rules
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER analyzer
CMD ["python", "server.py"]
