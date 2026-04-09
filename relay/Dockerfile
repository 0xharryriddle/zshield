FROM rust:1.78-bookworm AS builder
WORKDIR /app

COPY relay/Cargo.toml relay/Cargo.lock ./relay/
RUN mkdir -p relay/src && \
    printf 'fn main() {}\n' > relay/src/main.rs && \
    cargo build --manifest-path relay/Cargo.toml --release && \
    rm -rf relay/src

COPY relay ./relay
RUN cargo build --manifest-path relay/Cargo.toml --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y ca-certificates curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=builder /app/relay/target/release/zshield-relay /usr/local/bin/zshield-relay
EXPOSE 8080
CMD ["zshield-relay", "--bind", "0.0.0.0:8080"]
