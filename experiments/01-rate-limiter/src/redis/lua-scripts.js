/**
 * Atomic Token Bucket script using Redis server TIME.
 * KEYS[1]: bucket hash key
 * ARGV[1]: capacity
 * ARGV[2]: refillRate (tokens/sec)
 * ARGV[3]: cost
 * Returns: { allowed (0|1), remainingStr, retryAfterSeconds, reason }
 */
export const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_rate = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local eps = 1e-9

local t = redis.call('TIME')
local now_ms = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)

local state = redis.call('HMGET', key, 'tokens', 'last_refill_ms')
local tokens = tonumber(state[1])
local last_refill_ms = tonumber(state[2])

if tokens == nil or last_refill_ms == nil then
  tokens = capacity
  last_refill_ms = now_ms
elseif now_ms > last_refill_ms then
  local elapsed_sec = (now_ms - last_refill_ms) / 1000.0
  tokens = math.min(capacity, tokens + (elapsed_sec * refill_rate))
  if math.abs(capacity - tokens) <= eps then
    tokens = capacity
  end
  last_refill_ms = now_ms
end

local ttl_ms = math.max(1000, math.ceil((capacity / refill_rate) * 1000 * 2))

if cost > capacity + eps then
  local deficit = math.max(0, cost - tokens)
  local retry_after = math.max(1, math.ceil(deficit / refill_rate))
  redis.call('HSET', key, 'tokens', tostring(tokens), 'last_refill_ms', tostring(last_refill_ms))
  redis.call('PEXPIRE', key, ttl_ms)
  return { 0, tostring(tokens), retry_after, 'cost_exceeds_capacity' }
end

if tokens + eps >= cost then
  tokens = math.max(0, tokens - cost)
  if tokens <= eps then
    tokens = 0
  end
  redis.call('HSET', key, 'tokens', tostring(tokens), 'last_refill_ms', tostring(last_refill_ms))
  redis.call('PEXPIRE', key, ttl_ms)
  return { 1, tostring(tokens), 0, '' }
end

local deficit = math.max(0, cost - tokens)
local retry_after = math.max(1, math.ceil(deficit / refill_rate))
redis.call('HSET', key, 'tokens', tostring(tokens), 'last_refill_ms', tostring(last_refill_ms))
redis.call('PEXPIRE', key, ttl_ms)
return { 0, tostring(tokens), retry_after, 'insufficient_tokens' }
`;

/**
 * Atomic Exact Sliding Window Log using a Redis Sorted Set (ZSET).
 * Member format: "<timestampMs>:<cost>:<uniqueId>"
 * Score: timestampMs
 * KEYS[1]: zset key
 * ARGV[1]: limit
 * ARGV[2]: windowMs
 * ARGV[3]: cost
 * ARGV[4]: uniqueId
 */
export const SLIDING_WINDOW_LOG_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])
local unique_id = ARGV[4]

local t = redis.call('TIME')
local now_ms = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local cutoff_ms = now_ms - window_ms

redis.call('ZREMRANGEBYSCORE', key, '-inf', cutoff_ms)

local members = redis.call('ZRANGE', key, 0, -1)
local active_units = 0
for _, m in ipairs(members) do
  local _, c_str = string.match(m, "^(%d+):([%d%.]+):")
  if c_str ~= nil then
    active_units = active_units + tonumber(c_str)
  end
end

if cost > limit then
  local rem = math.max(0, limit - active_units)
  local retry_after = math.max(1, math.ceil(window_ms / 1000.0))
  return { 0, tostring(rem), retry_after, 'cost_exceeds_limit' }
end

if active_units + cost <= limit then
  local member = tostring(now_ms) .. ':' .. tostring(cost) .. ':' .. unique_id
  redis.call('ZADD', key, now_ms, member)
  redis.call('PEXPIRE', key, window_ms)
  local rem = math.max(0, limit - (active_units + cost))
  return { 1, tostring(rem), 0, '' }
end

local required_free = (active_units + cost) - limit
local freed = 0
local retry_after = math.max(1, math.ceil(window_ms / 1000.0))
for _, m in ipairs(members) do
  local ts_str, c_str = string.match(m, "^(%d+):([%d%.]+):")
  if ts_str ~= nil and c_str ~= nil then
    freed = freed + tonumber(c_str)
    if freed >= required_free then
      local earliest_ms = tonumber(ts_str) + window_ms
      local wait_ms = math.max(1, earliest_ms - now_ms)
      retry_after = math.max(1, math.ceil(wait_ms / 1000.0))
      break
    end
  end
end

redis.call('PEXPIRE', key, window_ms)
local rem = math.max(0, limit - active_units)
return { 0, tostring(rem), retry_after, 'limit_exceeded' }
`;

/**
 * Atomic Sliding Window Counter (approximate O(1) memory) using a Redis Hash.
 * KEYS[1]: hash key
 * ARGV[1]: limit
 * ARGV[2]: windowMs
 * ARGV[3]: cost
 */
export const SLIDING_WINDOW_COUNTER_LUA = `
local key = KEYS[1]
local limit = tonumber(ARGV[1])
local window_ms = tonumber(ARGV[2])
local cost = tonumber(ARGV[3])

local t = redis.call('TIME')
local now_ms = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
local window_start = math.floor(now_ms / window_ms) * window_ms

local state = redis.call('HMGET', key, 'prev_start', 'prev_units', 'curr_start', 'curr_units')
local prev_start = tonumber(state[1])
local prev_units = tonumber(state[2]) or 0
local curr_start = tonumber(state[3])
local curr_units = tonumber(state[4]) or 0

if curr_start == nil then
  prev_start = window_start - window_ms
  prev_units = 0
  curr_start = window_start
  curr_units = 0
elseif window_start > curr_start then
  local skipped = math.floor((window_start - curr_start) / window_ms)
  if skipped == 1 then
    prev_start = curr_start
    prev_units = curr_units
  else
    prev_start = window_start - window_ms
    prev_units = 0
  end
  curr_start = window_start
  curr_units = 0
end

local elapsed_in_curr = math.max(0, now_ms - curr_start)
local curr_weight = math.min(1.0, elapsed_in_curr / window_ms)
local prev_weight = math.max(0.0, 1.0 - curr_weight)
local estimated = (prev_units * prev_weight) + curr_units
local ttl_ms = window_ms * 2

if cost > limit then
  local rem = math.max(0, limit - estimated)
  return { 0, tostring(rem), math.max(1, math.ceil(window_ms / 1000.0)), 'cost_exceeds_limit' }
end

if estimated + cost <= limit then
  curr_units = curr_units + cost
  local next_est = estimated + cost
  local rem = math.max(0, limit - next_est)
  redis.call('HSET', key,
    'prev_start', tostring(prev_start),
    'prev_units', tostring(prev_units),
    'curr_start', tostring(curr_start),
    'curr_units', tostring(curr_units)
  )
  redis.call('PEXPIRE', key, ttl_ms)
  return { 1, tostring(rem), 0, '' }
end

local rem_in_window_ms = math.max(1000, (curr_start + window_ms) - now_ms)
local retry_after = prev_weight > 0
  and math.max(1, math.ceil(rem_in_window_ms / 1000.0))
  or math.max(1, math.ceil(window_ms / 1000.0))

redis.call('HSET', key,
  'prev_start', tostring(prev_start),
  'prev_units', tostring(prev_units),
  'curr_start', tostring(curr_start),
  'curr_units', tostring(curr_units)
)
redis.call('PEXPIRE', key, ttl_ms)
local rem = math.max(0, limit - estimated)
return { 0, tostring(rem), retry_after, 'limit_exceeded' }
`;
