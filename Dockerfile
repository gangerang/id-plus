FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# an OSM OAuth2 app whose redirect URI is https://<this site>/land.html, for signing in from this domain
ARG ID_API_CONNECTION_URL
ARG ID_API_CONNECTION_API_URL
ARG ID_API_CONNECTION_CLIENT_ID
# the build fetches from servers far from Sydney, slower than Node's 250 ms IPv4/IPv6 race allows
ENV NODE_OPTIONS=--no-network-family-autoselection
RUN npm run all

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
