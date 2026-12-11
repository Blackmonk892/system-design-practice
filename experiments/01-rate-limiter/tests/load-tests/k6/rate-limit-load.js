import http from "k6/http";
import { check } from "k6";
import { Counter } from "k6/metrics";

const TOTAL_REQUESTS = Number(__ENV.TOTAL_REQUESTS || 1000);
const VUS = Number(__ENV.VUS || 10);
const TARGET_URLS = (__ENV.TARGET_URLS || "http://127.0.0.1:3000")
  .split(",")
  .map((u) => u.trim())
  .filter(Boolean);
const ALGO = __ENV.ALGO || "token-bucket";
const KEY_POOL_SIZE = Number(__ENV.KEY_POOL_SIZE || 200);

const allowed200 = new Counter("rate_limiter_allowed_200");
const throttled429 = new Counter("rate_limiter_throttled_429");
const unexpectedErrors = new Counter("rate_limiter_unexpected_errors");

export const options = {
  scenarios: {
    shared_volume: {
      executor: "shared-iterations",
      vus: VUS,
      iterations: TOTAL_REQUESTS,
      maxDuration: "30m",
    },
  },
  thresholds: {
    rate_limiter_unexpected_errors: ["count==0"],
    http_req_duration: ["p(95)<250"],
  },
};

export default function () {
  const iter = __ITER + __VU * 100000;
  const baseUrl = TARGET_URLS[iter % TARGET_URLS.length];
  const clientKey = `k6-load-key-${iter % KEY_POOL_SIZE}`;

  const res = http.get(`${baseUrl}/api/resource`, {
    headers: {
      "x-api-key": clientKey,
      "x-algorithm": ALGO,
    },
    tags: { algo: ALGO },
  });

  if (res.status === 200) {
    allowed200.add(1);
  } else if (res.status === 429) {
    throttled429.add(1);
  } else {
    unexpectedErrors.add(1);
  }

  check(res, {
    "status is 200 or 429": (r) => r.status === 200 || r.status === 429,
    "has rate limit header": (r) => Boolean(r.headers["X-Ratelimit-Limit"]),
  });
}
