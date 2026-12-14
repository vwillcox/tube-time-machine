# The app behind Caddy. Built from the project folder (see compose.yaml); only what the app loads goes in:
# not tools/, not the original scans in maps/src/, not the videos.
FROM caddy:2-alpine
COPY deploy/Caddyfile /etc/caddy/Caddyfile
COPY index.html sw.js ATTRIBUTION.md /srv/
COPY css /srv/css
COPY js /srv/js
COPY data /srv/data
COPY img /srv/img
COPY models /srv/models
COPY maps/*.jpg /srv/maps/
COPY maps/overlay /srv/maps/overlay
COPY maps/thumbs /srv/maps/thumbs
# mark the page as the hosted demo: the app then counts visits for the usage page (js/demo.js). No cookie needed.
RUN sed -i 's|<html lang="en">|<html lang="en" data-demo>|' /srv/index.html && grep -q '<html lang="en" data-demo>' /srv/index.html
# readable by Caddy whatever the permissions were where the files came from
RUN chmod -R a+rX /srv /etc/caddy
