# Log Shipping (Production)

In production the backend emits structured JSON logs to **stdout** so a central
log collector can ingest them. Local rotating files (`backend/logs/app-*.log`)
are disabled when `LOG_SHIPPING=true` (the default in production).

## Application configuration

| Variable | Value | Notes |
|---|---|---|
| `NODE_ENV` | `production` | Enables JSON log format. |
| `LOG_SHIPPING` | `true` | JSON to stdout only; no local rotating files. |
| `LOG_LEVEL` | `info` | Minimum severity emitted. |

Each log line is a single JSON object, e.g.:

```json
{"level":"info","message":"Server started","service":"stellarkraal-api","requestId":"abc-123","timestamp":"2026-01-01T00:00:00.000Z"}
```

## Option A — Grafana Loki (recommended)

Run the collector as a sidecar or DaemonSet that reads container stdout.

`docker-compose.prod.yml` (excerpt):

```yaml
services:
  loki:
    image: grafana/loki:3.0.0
    command: -config.file=/etc/loki/local-config.yaml
    ports:
      - "3100:3100"

  promtail:
    image: grafana/promtail:3.0.0
    volumes:
      - /var/lib/docker/containers:/var/lib/docker/containers:ro
      - ./promtail-config.yml:/etc/promtail/config.yml:ro
    command: -config.file=/etc/promtail/config.yml
    depends_on:
      - loki
```

`promtail-config.yml`:

```yaml
server:
  http_listen_port: 9080
clients:
  - url: http://loki:3100/loki/api/v1/push
scrape_configs:
  - job_name: docker
    docker_sd_configs:
      - host: unix:///var/run/docker.sock
        refresh_interval: 5s
    relabel_configs:
      - source_labels: ['__meta_docker_container_name']
        target_label: 'container'
    pipeline_stages:
      - json:
          expressions:
            level: level
            service: service
            requestId: requestId
      - labels:
          level:
          service:
```

Query in Grafana: `{service="stellarkraal-api"} |= "error"`.

## Option B — AWS CloudWatch Logs

Use the CloudWatch agent (or the `awslogs` Docker driver) to ship stdout.

`docker-compose.prod.yml` (excerpt):

```yaml
services:
  backend:
    logging:
      driver: awslogs
      options:
        awslogs-region: us-east-1
        awslogs-group: /stellarkraal/backend
        awslogs-stream: production
        awslogs-create-group: "true"
```

Or with the CloudWatch agent (`/opt/aws/amazon-cloudwatch-agent/etc/amazon-cloudwatch-agent.json`):

```json
{
  "logs": {
    "logs_collected": {
      "files": {
        "collect_list": [
          {
            "file_path": "/var/lib/docker/containers/*/*-json.log",
            "log_group_name": "/stellarkraal/backend",
            "log_stream_name": "{instance_id}",
            "timestamp_format": "%Y-%m-%dT%H:%M:%S.%fZ"
          }
        ]
      }
    }
  }
}
```

CloudWatch Logs Insights query:

```
fields @timestamp, level, message, requestId
| filter service = "stellarkraal-api"
| sort @timestamp desc
```

## Verification

```bash
docker compose -f docker-compose.prod.yml logs -f backend | head -n 5
```

Each line should be valid JSON containing `level`, `message`, `service`, and
`timestamp`.
