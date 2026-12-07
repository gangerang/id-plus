FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# the OSM OAuth2 app for id-plus.al3x.au, whose redirect URI is https://id-plus.al3x.au/land.html
ARG ID_API_CONNECTION_URL=https://www.openstreetmap.org
ARG ID_API_CONNECTION_API_URL=https://api.openstreetmap.org
ARG ID_API_CONNECTION_CLIENT_ID=uzCUURBssknnZoIqVxD0Ciez-NSA51-uspS3pWxhW9E
# the Strava heatmap proxy's access key, set in Coolify rather than here
ARG ID_STRAVA_HEAT_KEY
# the build fetches from servers far from Sydney, slower than Node's 250 ms IPv4/IPv6 race allows
ENV NODE_OPTIONS=--no-network-family-autoselection
RUN npm run all && node scripts/hash_assets.js

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
