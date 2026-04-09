import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  vus: 10,
  duration: '30s',
  thresholds: {
    http_req_failed: ['rate<0.05'],
    http_req_duration: ['p(95)<1000'],
  },
};

const relayUrl = __ENV.ZSHIELD_RELAY_URL || 'http://127.0.0.1:8080';

export default function () {
  const health = http.get(`${relayUrl}/health`);
  check(health, {
    'health is 200': (r) => r.status === 200,
  });

  const status = http.get(`${relayUrl}/status`);
  check(status, {
    'status is 200': (r) => r.status === 200,
  });

  const metrics = http.get(`${relayUrl}/metrics`);
  check(metrics, {
    'metrics is 200': (r) => r.status === 200,
  });

  sleep(1);
}
