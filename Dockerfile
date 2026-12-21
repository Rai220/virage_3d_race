FROM docker.io/library/node:24-alpine@sha256:315dfd2667ee8871f17e3ff68ceb3712a85c42f50356853103d1d341e7b5fb70
WORKDIR /app
COPY package.json server.mjs relay.mjs leaderboard.mjs pilotname.js raceclass.js tracks.js ./
RUN mkdir -p /vault && chown node:node /vault
ENV RECORDS_DIR=/vault TRUST_PROXY=1 ORIGINS=https://krestnikov.org,https://rai220.github.io
USER 1000:1000
EXPOSE 8080
CMD ["node","server.mjs"]
