/**
 * Writing tutor: the renderer for the "✏ Writing tutor" widget — the sibling
 * of "✏ Writing check". When the student writes a prompt in their native
 * language (they couldn't express it in the learning language), this teaches
 * them the words, grammar, and whole-sentence expression for that thought.
 *
 * The review dispatch (which mode to render) lives in grammar.ts; this module
 * only renders the tutor payload.
 */

import type { ExtensionContext } from '@earendil-works/pi-coding-agent'
import type { TutorResult } from './core.ts'
import { createPanelCard, wrapLines } from './tui.ts'

const WIDGET_KEY = 'language-learn'

export function showTutorWidget(ctx: ExtensionContext, tutor: TutorResult): void {
  ctx.ui.setWidget(WIDGET_KEY, (_tui, theme) =>
    createPanelCard(
      {
        title: theme.fg('accent', theme.bold('✏ Writing tutor')),
        borderColor: 'dim',
        theme
      },
      (width) => {
        const lines: string[] = []

        // Whole-sentence expression — the natural way to say the whole thought.
        if (tutor.sentence) {
          lines.push(`${theme.fg('accent', '◇')} ${theme.fg('success', tutor.sentence)}`)
        }

        // Key vocabulary — each word with a short note in the native language.
        if (tutor.words.length > 0) {
          if (lines.length > 0) lines.push('')
          lines.push(theme.fg('muted', theme.bold('Words')))
          for (const w of tutor.words) {
            lines.push(`  ${theme.fg('accent', w.word)}  ${theme.fg('dim', w.note)}`)
          }
        }

        // Grammar — the structures carrying the sentence, each explained.
        if (tutor.grammar.length > 0) {
          if (lines.length > 0) lines.push('')
          lines.push(theme.fg('muted', theme.bold('Grammar')))
          for (const g of tutor.grammar) {
            lines.push(`  ${theme.fg('accent', g.structure)}  ${theme.fg('dim', g.note)}`)
          }
        }

        return wrapLines(lines, width)
      }
    )
  )
}

/** Hide the tutor widget (shared widget key with the check). */
export function hideTutorWidget(ctx: ExtensionContext): void {
  ctx.ui.setWidget(WIDGET_KEY, undefined)
}
