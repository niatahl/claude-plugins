import type { EngineInterface, Register, ThemeScene, ThemeSetArgs } from 'claude-code'

import { bladeNoir } from './themes/blade-noir.js'
import { machineCult } from './themes/machine-cult.js'
import { neonDistrict } from './themes/neon-district.js'
import { neoTokyo } from './themes/neo-tokyo.js'
import type { Theme } from './themes/theme.js'

// Every look /skin can switch to. Add a theme: write a file in themes/,
// then list it here.
const THEMES: readonly Theme[] = [neonDistrict, bladeNoir, neoTokyo, machineCult]
const DEFAULT = neonDistrict.id
const STORE_KEY = 'theme'
const STATIC_KEY = 'static'
const OFF = 'off'
// /theme is Claude Code's own, so the switcher is /skin.
const COMMAND = 'skin'

// Static mode, for when system resources are precious: every scene already
// has a reduced-motion rule that stops its animation and hides what only
// makes sense moving, so static mode turns that rule on whatever the system
// says, and the backdrop is drawn as a plain image rather than a live frame.
const REDUCED = '@media (prefers-reduced-motion: reduce)'
const still = (scene: string): string => scene.replace(REDUCED, '@media all')
const STILL = new Map(THEMES.map(t => [t.id, still(t.scene)]))
// The backdrop's scene name carries the mode, so the Backdrop hook reads it
// from its own props and a toggle re-draws through $.theme.set. A scene name
// takes only letters, digits, _ and - (up to 64), so no dot.
const STATIC_SUFFIX = '--static'

const listing = (current: string, isStatic: boolean): string =>
  [
    'Themes:',
    ...THEMES.map(t => `${t.id === current ? '▸' : ' '} ${t.id}: ${t.blurb}`),
    `${current === OFF ? '▸' : ' '} off: the app's own look`,
    '',
    `Static mode: ${isStatic ? 'on, no animation' : 'off'}.`,
    '',
    `Switch with /${COMMAND} <name>. Toggle static mode with /${COMMAND} static.`,
  ].join('\n')

const apply = async ($: EngineInterface, t: Theme, isStatic: boolean): Promise<void> => {
  const unpainted = t.problems.find(line => line.startsWith("Desktop won't paint"))

  if (unpainted !== undefined) {
    $.ui.toast(`${t.label}: ${unpainted}`)
  }
  const { backdrop } = t.look
  const stillScene: ThemeScene | undefined =
    isStatic && backdrop !== undefined && 'scene' in backdrop && typeof backdrop.scene === 'string'
      ? { scene: `${backdrop.scene}${STATIC_SUFFIX}`, glass: 'glass' in backdrop ? backdrop.glass : undefined }
      : undefined
  const look: ThemeSetArgs = stillScene === undefined ? t.look : { ...t.look, backdrop: stillScene }
  // Where no surface draws a look (the terminal, editors) this does nothing,
  // by design: no notice about it.
  await $.theme.set(look)
}

const chosen = async ($: EngineInterface): Promise<string> => {
  const stored = await $.store.get(STORE_KEY)

  return typeof stored === 'string' && (stored === OFF || THEMES.some(t => t.id === stored))
    ? stored
    : DEFAULT
}

const isStill = async ($: EngineInterface): Promise<boolean> => (await $.store.get(STATIC_KEY)) === true

// The theme and static mode are global: $.store is one file for every session
// of this install. A session reads it when it starts, and again on each prompt,
// so a /skin in one window reaches windows already open on their next message.
// `shown` is what this session drew ('' until it drew anything).
let shown = ''
const lookKey = (id: string, isStatic: boolean): string => `${id}|${isStatic}`

const show = async ($: EngineInterface, id: string, isStatic: boolean): Promise<void> => {
  const t = THEMES.find(one => one.id === id)

  if (t !== undefined) {
    await apply($, t, isStatic)
  } else if (id === OFF && shown !== '' && !shown.startsWith(`${OFF}|`)) {
    // Clear only a look this session drew, never one another plugin set.
    await $.theme.clear()
  }
  shown = lookKey(id, isStatic)
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: `Switch the look: ${THEMES.map(t => t.id).join(', ')} or off; static toggles animation`,
      argumentHint: '[name | off | static [on | off]]',
      immediate: true,
    })
    await show($, await chosen($), await isStill($))

    return next(e)
  })

  // Catch up with a /skin run in another window.
  on('prompt.submit', async ($, e, next) => {
    const id = await chosen($)
    const isStatic = await isStill($)

    if (lookKey(id, isStatic) !== shown) {
      await show($, id, isStatic).catch(() => undefined)
    }

    return next(e)
    // A theme must never stand between a person and their prompt.
  }).catch(($, e, next) => next(e))

  on('command.run', { command: COMMAND }, async ($, e) => {
    const ask = e.args.trim().toLowerCase()
    const current = await chosen($)
    const isStatic = await isStill($)

    if (ask === '') {
      return { text: listing(current, isStatic) }
    }

    if (ask === 'static' || ask.startsWith('static ')) {
      const word = ask.slice('static'.length).trim()

      if (word !== '' && word !== 'on' && word !== 'off') {
        return { text: `Static mode takes on or off, or nothing to toggle it.` }
      }
      const next = word === '' ? !isStatic : word === 'on'

      // Draw first, then remember: a switch that fails leaves the setting as it was.
      await show($, current, next)
      await $.store.set(STATIC_KEY, next)

      return { text: next ? 'Static mode on: the backdrop is drawn still.' : 'Static mode off: the backdrop moves again.' }
    }

    if (ask === OFF) {
      await $.theme.clear()
      shown = lookKey(OFF, isStatic)
      await $.store.set(STORE_KEY, OFF)

      return { text: "Theme off: back to the app's own look." }
    }
    const t = THEMES.find(one => one.id === ask || one.id.startsWith(ask) || one.label.toLowerCase() === ask)

    if (t === undefined) {
      return { text: `No theme called "${ask}".\n\n${listing(current, isStatic)}` }
    }
    await show($, t.id, isStatic)
    await $.store.set(STORE_KEY, t.id)

    return { text: `Theme: ${t.label}${isStatic ? ' (static)' : ''}.` }
  }).catch(($, e, next) =>
    next.called ? next(e) : { text: 'The theme could not be switched this time. Try again.' },
  )

  on('ui.render', { component: 'Backdrop' }, ($, e, next) => {
    const isStatic = e.props.scene.endsWith(STATIC_SUFFIX)
    const id = isStatic ? e.props.scene.slice(0, -STATIC_SUFFIX.length) : e.props.scene
    const t = THEMES.find(one => one.id === id)

    if ((e.surface !== 'desktop' && e.surface !== 'mobile') || t === undefined) {
      return next(e)
    }
    const { Svg } = $.ui.resolve(e)

    return isStatic ? (
      <Svg source={STILL.get(t.id) ?? t.scene} alt={`${t.label} backdrop, still`} />
    ) : (
      <Svg source={t.scene} alt={`${t.label} backdrop`} isInteractive />
    )
  })
}
