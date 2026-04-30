FROM oven/bun:alpine

WORKDIR /app

COPY . ./

RUN mkdir -p /uploads

EXPOSE 3000

VOLUME ["/uploads"]

CMD ["bun", "run", "start"]
