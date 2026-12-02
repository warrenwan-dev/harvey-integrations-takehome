FROM node:24-alpine AS frontend
RUN apk add --no-cache libc6-compat
WORKDIR /src
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
ENV NEXT_TELEMETRY_DISABLED=1
ENV NEXT_STATIC_EXPORT=1
RUN npm run build

FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV FRONTEND_DIR=/app/frontend_dist

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app.py .
COPY --from=frontend /src/out ./frontend_dist

EXPOSE 8000

CMD ["flask", "--app", "app", "run", "--host", "0.0.0.0", "--port", "8000"]
