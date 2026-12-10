FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3-libgpiod libgpiod2 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY edge/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY edge/ .
CMD ["python", "-m", "qatra_edge"]
