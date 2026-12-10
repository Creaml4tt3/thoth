# thoth-mcp in a container, for MCP directories that build a server to inspect it (Glama).
# It answers initialize and tools/list. Tool calls need the Thoth app's socket, which a container reaches only on a
# Linux host and only if you mount the app's mcp folder: podman run -i -v ~/.local/share/com.thothnotes.desktop/mcp:/mcp
# thoth-mcp --socket /mcp/thoth.sock. On macOS and Windows, run the thoth-mcp that comes with the app instead.
# Build from the repo root: podman build -f crates/thoth-mcp/Dockerfile -t thoth-mcp .
FROM docker.io/library/rust:1-slim-trixie AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates/thoth-host crates/thoth-host
COPY crates/thoth-mcp crates/thoth-mcp
# The desktop app is a workspace member but no part of this program.
RUN sed -i 's#, "apps/desktop/src-tauri"##' Cargo.toml && cargo build --release -p thoth-mcp

FROM docker.io/library/debian:trixie-slim
# The official MCP Registry checks this against server.json's name.
LABEL io.modelcontextprotocol.server.name="io.github.creaml4tt3/thoth"
LABEL org.opencontainers.image.source="https://github.com/Creaml4tt3/thoth"
COPY --from=build /src/target/release/thoth-mcp /usr/local/bin/thoth-mcp
USER 65534:65534
ENTRYPOINT ["thoth-mcp"]
