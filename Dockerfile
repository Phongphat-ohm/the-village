# Stage 1: Build pure-Rust API server (excluding src-tauri GUI)
FROM rust:1-slim-bookworm AS builder
WORKDIR /app

RUN printf '[workspace]\nmembers = ["crates/village-core", "crates/village-server"]\nresolver = "2"\n\n[workspace.package]\nversion = "0.1.0"\nedition = "2021"\nlicense = "MIT"\n' > Cargo.toml

COPY crates/village-core ./crates/village-core
COPY crates/village-server ./crates/village-server

RUN cargo build --release -p village-server --bin village-server && \
    strip /app/target/release/village-server

# Stage 2: Minimal non-root runtime
FROM debian:bookworm-slim
RUN apt-get update -o Acquire::Retries=5 && apt-get install -y -o Acquire::Retries=5 --no-install-recommends ca-certificates curl && \
    rm -rf /var/lib/apt/lists/* && \
    groupadd -r village && useradd -r -g village village

COPY --from=builder /app/target/release/village-server /usr/local/bin/village-server
USER village

ENV PORT=8080 \
    RUN_MIGRATIONS=true \
    LOG_FORMAT=json \
    RUST_LOG=village_server=info,tower_http=info

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS "http://127.0.0.1:${PORT:-8080}/health" || exit 1

CMD ["/usr/local/bin/village-server"]
