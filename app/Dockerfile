FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN useradd -u 10001 hub && mkdir /data && chown hub /data
COPY . .
USER hub
CMD ["python", "app.py"]
