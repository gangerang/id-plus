FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# an OSM OAuth2 app whose redirect URI is https://<this site>/land.html, for signing in from this domain
ARG ID_API_CONNECTION_URL
ARG ID_API_CONNECTION_CLIENT_ID
RUN npm run all

FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
