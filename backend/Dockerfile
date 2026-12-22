FROM python:3.11-slim

WORKDIR /app

# Install dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy application source; .env is excluded by .dockerignore
COPY . .

# Expose the API port
EXPOSE 3000

# Configure unbuffered logs
ENV PYTHONUNBUFFERED=1

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "3000"]