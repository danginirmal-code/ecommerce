FROM node:22-alpine

WORKDIR /app

# Copy root package files
COPY package*.json ./

# Install production dependencies
RUN npm install --omit=dev

# Copy backend source code
COPY backend/ ./backend/

EXPOSE 5000

CMD ["node", "server.js"]