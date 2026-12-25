import http from 'node:http';

export function createServer() {
  return http.createServer((req, res) => {
    res.end('TODO');
  });
}
