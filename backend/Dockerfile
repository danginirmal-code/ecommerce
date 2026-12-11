FROM node:22-alpine

WORKDIR /app

# Copy backend package files
COPY package*.json ./

# Install dependencies
RUN npm ci --omit=dev

# Copy backend source code
COPY . .

EXPOSE 5001

CMD ["npm", "start"]
