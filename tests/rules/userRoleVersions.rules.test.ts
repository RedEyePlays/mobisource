import { readFileSync } from 'node:fs'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc } from 'firebase/firestore'
import { afterAll, afterEach, beforeAll, describe, it } from 'vitest'

let testEnv: RulesTestEnvironment

const VERSION_DOC = { bumpedAt: new Date('2026-08-31') }

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')

  testEnv = await initializeTestEnvironment({
    projectId: 'demo-mobisource',
    firestore: {
      rules: readFileSync('firestore.rules', 'utf8'),
      host,
      port: Number(port),
    },
  })
})

afterEach(async () => {
  await testEnv.clearFirestore()
})

afterAll(async () => {
  await testEnv.cleanup()
})

describe('userRoleVersions rules', () => {
  it('denies an unauthenticated read', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'userRoleVersions/user1'), VERSION_DOC)
    })
    const db = testEnv.unauthenticatedContext().firestore()
    await assertFails(getDoc(doc(db, 'userRoleVersions/user1')))
  })

  it('allows a signed-in user to read their own doc', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'userRoleVersions/user1'), VERSION_DOC)
    })
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertSucceeds(getDoc(doc(db, 'userRoleVersions/user1')))
  })

  it("denies reading someone else's doc, even for an owner — this is a self-only watch, not an admin listing", async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'userRoleVersions/user2'), VERSION_DOC)
    })
    const db = testEnv.authenticatedContext('owner1', { role: 'owner' }).firestore()
    await assertFails(getDoc(doc(db, 'userRoleVersions/user2')))
  })

  it('denies a write from anyone, including the doc owner — only setUserRole/disableUser (Admin SDK) write it', async () => {
    const db = testEnv.authenticatedContext('user1').firestore()
    await assertFails(setDoc(doc(db, 'userRoleVersions/user1'), VERSION_DOC))
  })
})
