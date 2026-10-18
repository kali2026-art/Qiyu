import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'

// vitest 未开启 globals，Testing Library 不会自动清理，需要手动注册。
afterEach(() => {
  cleanup()
})
