import React from 'react'
import { Box, Text, useTheme } from 'src/ink.js'

declare const MACRO: { VERSION: string; DISPLAY_VERSION?: string }

const WELCOME_V2_WIDTH = 58

const ROBOT_FRAMES = [
  [
    '        .-""""-.        ',
    '       /  .--.  \\       ',
    '      |  |o  o|  |      ',
    '      |  | -- |  |      ',
    '      |  |____|  |      ',
    '   .--|   ____   |--.   ',
    '  /___|__/ __ \\__|___\\  ',
    '     / /_/  \\_\\ \\       ',
    '    /_/  /\\  \\_\\_\\      ',
  ],
  [
    '        .-""""-.        ',
    '       /  .--.  \\       ',
    '      |  |o  o|  |      ',
    '      |  | >< |  |      ',
    '      |  |____|  |      ',
    '   .--|   ____   |--.   ',
    '  /___|__/ __ \\__|___\\  ',
    '     / /_/  \\_\\ \\       ',
    '    /_/  /\\  \\_\\_\\      ',
  ],
  [
    '        .-""""-.        ',
    '       /  .--.  \\       ',
    '      |  |-  -|  |      ',
    '      |  | __ |  |      ',
    '      |  |____|  |      ',
    '   .--|   ____   |--.   ',
    '  /___|__/ __ \\__|___\\  ',
    '     / /_/  \\_\\ \\       ',
    '    /_/  /\\  \\_\\_\\      ',
  ],
]

function center(line: string): string {
  const pad = Math.max(0, Math.floor((WELCOME_V2_WIDTH - line.length) / 2))
  return `${' '.repeat(pad)}${line}`
}

function getBorder(theme: string): string {
  return ['light', 'light-daltonized', 'light-ansi'].includes(theme)
    ? '----------------------------------------------------------'
    : '══════════════════════════════════════════════════════════'
}

export function WelcomeV2() {
  const [theme] = useTheme()
  const [frameIndex, setFrameIndex] = React.useState(0)

  React.useEffect(() => {
    const interval = setInterval(() => {
      setFrameIndex(current => (current + 1) % ROBOT_FRAMES.length)
    }, 700)
    return () => clearInterval(interval)
  }, [])

  const border = getBorder(theme)
  const frame = ROBOT_FRAMES[frameIndex] ?? ROBOT_FRAMES[0]

  return (
    <Box width={WELCOME_V2_WIDTH} flexDirection="column">
      <Text>
        <Text color="claude">Open Tony </Text>
        <Text dimColor>v{MACRO.DISPLAY_VERSION ?? MACRO.VERSION}</Text>
      </Text>
      <Text dimColor>{border}</Text>
      <Text>
        <Text color="claude">System online </Text>
        <Text dimColor>interactive assistant ready</Text>
      </Text>
      <Text>{' '}</Text>
      {frame.map(line => (
        <Text key={line}>
          <Text color="claude">{center(line)}</Text>
        </Text>
      ))}
      <Text>{' '}</Text>
      <Text dimColor>{border}</Text>
    </Box>
  )
}
