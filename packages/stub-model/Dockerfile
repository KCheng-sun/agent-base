FROM node:22-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
# Node 22.6+ 支持直接运行 .ts（类型剥离）；生产镜像固定 22 的最新小版本
ENV STUB_MODEL_PORT=8080
EXPOSE 8080
CMD ["node", "--experimental-strip-types", "src/main.ts"]
