FROM --platform=$BUILDPLATFORM python:3.12-alpine AS fonts
WORKDIR /build
RUN pip install --no-cache-dir fonttools==4.60.2
ADD https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Regular.ttf regular.ttf
ADD https://raw.githubusercontent.com/lxgw/LxgwWenKai/v1.530/OFL.txt OFL.txt
ADD https://cdn.weread.qq.com/app/assets/test-font/fzys_reversed.ttf reference.ttf
COPY weread-beauty/prepare_ink_font.py .
RUN python prepare_ink_font.py --reference reference.ttf --system --output /ink && \
    python prepare_ink_font.py --reference reference.ttf regular.ttf 霞鹜文楷 --license-file OFL.txt --output /ink && \
    chmod 644 /ink/* OFL.txt

FROM --platform=$BUILDPLATFORM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod .
COPY weread-beauty/*.go weread-beauty/*.html ./weread-beauty/
COPY weread-beauty/core/ ./weread-beauty/core/
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS=linux GOARCH=$TARGETARCH go build -trimpath -ldflags="-s -w" -o /weread-proxy ./weread-beauty

FROM scratch
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/
COPY --from=build /weread-proxy /
COPY --from=fonts /ink/ /ink/
COPY --from=fonts /build/OFL.txt /licenses/WenKai-OFL.txt
USER 65534:65534
EXPOSE 8797
ENTRYPOINT ["/weread-proxy", "-fonts", "/ink"]
CMD ["-publish", "127.0.0.1:8797"]
