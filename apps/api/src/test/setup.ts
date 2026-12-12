process.env.DATABASE_URL ??= "file:./test.db";
process.env.JWT_SECRET ??= "local-test-secret-vitest-only-32-characters";
process.env.JWT_EXPIRES_IN ??= "8h";
