# syntax=docker/dockerfile:1.7

FROM --platform=$BUILDPLATFORM docker.io/library/golang:1.24-alpine AS builder
ARG TARGETOS=linux
ARG TARGETARCH=amd64

WORKDIR /src
RUN apk add --no-cache ca-certificates

COPY go.mod go.sum* ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath -ldflags="-s -w" -o /out/mynotes-backend ./cmd/server

FROM docker.io/library/alpine:3.21
RUN apk add --no-cache ca-certificates tzdata wget && \
    adduser -D -H -u 10001 mynotes && \
    mkdir -p /data/blobs && chown -R mynotes:mynotes /data

COPY --from=builder /out/mynotes-backend /usr/local/bin/mynotes-backend

USER mynotes
EXPOSE 8080
ENV PORT=8080 \
    STORAGE_BACKEND=local \
    BLOB_DIR=/data/blobs

HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/mynotes-backend"]
