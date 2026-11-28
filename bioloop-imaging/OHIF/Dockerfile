ARG OHIF_REPO=https://github.com/IUSCA/iusca-ohif.git
ARG OHIF_COMMIT=4d6c5b7d4842d1a90432a97d3446c3bf119092a5

FROM node:18-alpine AS builder
RUN apk add --no-cache git
ENV NODE_OPTIONS="--max-old-space-size=4096"
ENV PUBLIC_URL="/ohif/"
WORKDIR /app

ARG OHIF_REPO
ARG OHIF_COMMIT
COPY integration /app/integration
RUN node --test /app/integration/tests/*.test.cjs
RUN git init /app/Viewers \
    && git -C /app/Viewers remote add origin "${OHIF_REPO}" \
    && git -C /app/Viewers fetch --depth 1 origin "${OHIF_COMMIT}" \
    && git -C /app/Viewers checkout --detach FETCH_HEAD \
    && test "$(git -C /app/Viewers rev-parse HEAD)" = "${OHIF_COMMIT}"

# Apply reviewed viewer fixes on top of the exact pinned OHIF revision.
RUN git -C /app/Viewers apply --check /app/integration/fixes/series-thumbnail-identity.patch \
    && git -C /app/Viewers apply /app/integration/fixes/series-thumbnail-identity.patch \
    && git -C /app/Viewers apply --check /app/integration/fixes/request-errors.patch \
    && git -C /app/Viewers apply /app/integration/fixes/request-errors.patch \
    && git -C /app/Viewers apply --check /app/integration/fixes/series-policy-and-quiet-diagnostics.patch \
    && git -C /app/Viewers apply /app/integration/fixes/series-policy-and-quiet-diagnostics.patch \
    && CFNDAP_OHIF_SOURCE=/app/Viewers node --test /app/integration/tests/*.test.cjs

WORKDIR /app/Viewers
RUN yarn install --network-timeout 600000
RUN node /app/integration/prepare-build.cjs /app/Viewers "${OHIF_COMMIT}"
RUN yarn run build

FROM nginx:1.25-alpine
ARG OHIF_REPO
ARG OHIF_COMMIT
LABEL org.opencontainers.image.source="${OHIF_REPO}" \
      org.opencontainers.image.revision="${OHIF_COMMIT}"
COPY --from=builder /app/Viewers/platform/app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY integration/performance-bootstrap.js /opt/cfndap/performance-bootstrap.js
COPY integration/40-cfndap-performance.sh /docker-entrypoint.d/40-cfndap-performance.sh
RUN chmod +x /docker-entrypoint.d/40-cfndap-performance.sh
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]
