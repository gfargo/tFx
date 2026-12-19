import { fileURLToPath } from 'node:url'
import test from 'ava'
import { loadScenes, scenesProblems } from '@gfargo/tsoundkit/shots'

test('the screenshot scenes have no problems', async (t) => {
  const file = fileURLToPath(
    new URL('../../scripts/scenes.mjs', import.meta.url)
  )
  const scenes = await loadScenes(file)
  t.is(scenes.APP, 'tfx')
  t.deepEqual(scenesProblems({ ...scenes }), [])
})
