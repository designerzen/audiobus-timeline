import { defineConfig } from "vitest/config"

export default defineConfig({
	test: {
		environment: "node",
		// These play real audio in a browser: `pnpm test:rendered`.
		exclude: ["node_modules", "tests/rendered"]
	}
})
