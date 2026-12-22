
      message: 'You have exceeded the rate limit for this endpoint.',
      retryAfter: Math.ceil(options.windowMs / 60000),
      limit: options.max,
      current: req.rateLimit?.current || 0,
    });
    res.setHeader('Retry-After', Math.ceil(options.windowMs / 1000));
  },
});

/**
 * Slow down middleware for gradual throttling
 * Slows down responses when approaching limit
 */
const speedLimiter = slowDown({
  windowMs: STANDARD_WINDOW * 1000,
  delayAfter: Math.floor(STANDARD_LIMIT * 0.7), // Start slowing at 70%
  delayMs: 500, // Add 500ms delay per request
  maxDelayMs: 5000, // Max 5 seconds delay
});

// Export limiters
module.exports = {
  strictLimiter,
  standardLimiter,
  speedLimiter,
};
