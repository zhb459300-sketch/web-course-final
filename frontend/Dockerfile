FROM nginx:1.28-alpine
COPY deploy/frontend-nginx.conf /etc/nginx/conf.d/default.conf
COPY frontend/index.html frontend/app.js frontend/style.css /usr/share/nginx/html/
