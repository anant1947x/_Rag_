import { useEffect, useRef } from 'react'

// Draw the same little ink landscape at any pixel density, without a remote image request.
function draw(canvas: HTMLCanvasElement, dark: boolean) {
  const c = canvas.getContext('2d')!
  canvas.width = 1800
  canvas.height = 705
  c.scale(3, 3)
  const paper = dark ? '#181b23' : '#fdfdfc'
  const ink = dark ? '#99baff' : '#2553bf'
  const shade = dark ? '#779dff' : '#143f9c'
  let seed = 136
  const rand = () => {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const path = (pts: number[][], color: string, opacity = 1, width = 0) => {
    c.beginPath()
    for (const [x, y] of pts) c.lineTo(x, y)
    c.globalAlpha = opacity
    if (width) {
      c.strokeStyle = color
      c.lineWidth = width
      c.stroke()
    } else {
      c.fillStyle = color
      c.fill()
    }
  }
  const line = (x: number, y: number, end: number, bottom: number, w = 1, a = 1, color = ink) =>
    path(
      [
        [x, y],
        [end, bottom],
      ],
      color,
      a,
      w,
    )
  c.fillStyle = '#ffa45f'
  c.beginPath()
  c.arc(351, 68, 40, 0, 2 * Math.PI)
  c.fill()
  for (let i = 0; i < 1250; i++) {
    const x = rand() * 80 - 40,
      y = rand() * 80 - 40
    if (x * x + y * y < 1500) line(351 + x, 68 + y, 352 + x, 68 + y, rand() * 1.5, rand() * 0.6, paper)
  }
  for (const [x, y, w] of [
    [120, 72, 76],
    [404, 62, 54],
    [307, 88, 110],
    [255, 60, 40],
  ]) {
    for (let i = 0; i < 12; i++) {
      const j = x + rand() * w,
        k = y + rand() * 6
      line(j, k, j + rand() * w * 0.6, k, rand() * 0.9, 0.3)
    }
  }
  for (const [x, y, w] of [
    [253, 38, 9],
    [280, 22, 12],
    [305, 41, 7],
    [227, 52, 6],
  ]) {
    c.globalAlpha = 1
    c.strokeStyle = shade
    c.lineWidth = 1.8
    c.beginPath()
    c.moveTo(x - w, y - 3)
    c.quadraticCurveTo(x - 3, y - 3, x, y + 2)
    c.quadraticCurveTo(x + 3, y - 5, x + w, y - 6)
    c.stroke()
  }
  function pine(x: number, y: number, h: number, opacity: number) {
    const lean = 0.05 * h * (rand() - 0.5)
    line(x, y, x + lean, y - h, Math.max(0.7, h * 0.02), opacity, shade)
    for (let i = 0; i < h * 1.6; i++) {
      const p = rand() * 0.85
      const a = x + lean * (1 - p),
        b = y - h * (1 - p)
      const w = (rand() > 0.5 ? 1 : -1) * h * (0.02 + p * 0.2) * (0.35 + rand() * 0.65)
      path(
        [
          [a, b - h * 0.1],
          [a + w, b + Math.abs(w) * 0.55],
          [a, b],
        ],
        rand() > 0.4 ? ink : shade,
        opacity * 0.87,
      )
    }
  }
  // Subdivide the skyline, adding finer rock contours at every scale.
  function ridge(anchors: number[][], baseline: number, depth: number, trees = 0) {
    const points: number[][] = []
    function divide(x: number, y: number, u: number, v: number) {
      if (u - x < 1.5) {
        points.push([x, y])
        return
      }
      const mx = (x + u) / 2
      const my = (y + v) / 2 + (rand() - 0.5) * Math.pow(u - x, 0.76) * (trees ? 0.36 : 0.68)
      divide(x, y, mx, my)
      divide(mx, my, u, v)
    }
    for (let i = 1; i < anchors.length; i++) {
      const [x, y] = anchors[i - 1],
        [u, v] = anchors[i]
      divide(x, y, u, v)
    }
    const shape = [...points, [points.at(-1)![0], baseline], [points[0][0], baseline]]
    path(shape, paper)
    path(shape, ink, depth * (trees ? 0.46 : 0.085))
    c.save()
    c.clip()
    for (const [i, [x, y]] of points.entries()) {
      const slope = ((points[i + 8]?.[1] ?? y) - (points[i - 8]?.[1] ?? y)) / 16
      const h = baseline - y
      const intensity = Math.min(1, Math.max(0.13, 0.54 + slope * 0.94 + Math.sin(x * 0.22) * 0.12))
      const w = trees ? 0.95 : intensity
      const length = h * w * (0.55 + rand() * 0.8)
      const dx = -length * (0.62 + Math.sin(x * 0.096) * 0.18)
      path(
        [
          [x, y],
          [x + dx * 0.3 + rand() * 4, y + length * 0.34],
          [x + dx, y + length],
        ],
        ink,
        depth * (0.26 + rand() * 0.74),
        w * 1.6,
      )
      for (let j = 0; j < 12; j++) {
        const q = rand(),
          a = x + dx * q + rand() * 8,
          b = y + length * q
        line(a, b, a - rand() * 5, b + rand() * 7, rand() * 1.4, depth * 0.56)
      }
    }
    c.restore()
    path(points, ink, depth * 0.96, 0.95)
    if (trees)
      for (const [x, y] of points) {
        if (rand() < 0.48) pine(x, y + 1, rand() * trees + 1, depth)
      }
    line(points[0][0], baseline, points.at(-1)![0], baseline, 1, depth)
  }
  ridge(
    [
      [48, 155],
      [178, 98],
      [213, 112],
      [264, 71],
      [291, 99],
      [313, 93],
      [382, 122],
      [479, 86],
      [568, 160],
    ],
    160,
    0.37,
  )
  ridge(
    [
      [25, 150],
      [105, 112],
      [139, 119],
      [199, 66],
      [214, 79],
      [272, 131],
      [302, 138],
      [356, 114],
      [378, 119],
      [440, 74],
      [495, 133],
      [578, 164],
    ],
    164,
    0.75,
  )
  ridge(
    [
      [6, 160],
      [84, 130],
      [132, 119],
      [201, 141],
      [249, 143],
      [290, 169],
    ],
    169,
    0.65,
    8,
  )
  ridge(
    [
      [291, 169],
      [380, 141],
      [415, 144],
      [510, 116],
      [593, 158],
    ],
    169,
    0.73,
    11,
  )
  for (let i = 0; i < 640; i++) {
    const t = Math.pow(rand(), 1.7)
    const x = 295 + (rand() - 0.5) * (430 - t * 110)
    line(x, 169 + t * 61, x + rand() * 38, 169 + t * 61, 1.3 * rand(), (0.72 - t * 0.63) * rand())
  }
  ridge(
    [
      [0, 183],
      [45, 157],
      [134, 158],
      [185, 178],
      [273, 195],
    ],
    195,
    0.93,
    14,
  )
  ridge(
    [
      [352, 190],
      [401, 172],
      [442, 171],
      [511, 146],
      [565, 170],
      [600, 186],
    ],
    190,
    0.91,
    17,
  )
  for (const [x, y, h] of [
    [88, 180, 48],
    [114, 186, 86],
    [128, 183, 53],
    [145, 190, 62],
    [157, 192, 32],
    [470, 187, 56],
    [486, 187, 73],
    [512, 185, 47],
  ])
    pine(x, y, h, 1)
  for (let i = 0; i < 320; i++) {
    const x = 18 + rand() * 535
    if (x < 241 || x > 358) {
      const y = (x < 241 ? 196 : 191) + rand() * 14
      line(x, y, x + rand() * 30, y, rand() * 2.2, rand() * 0.82)
    }
  }
  const fade = c.createLinearGradient(0, 0, 600, 0)
  for (const [pos, a] of [
    [0, 0],
    [0.05, 0],
    [0.21, 1],
    [0.8, 1],
    [0.96, 0],
    [1, 0],
  ])
    fade.addColorStop(pos, 'rgba(0,0,0,' + a + ')')
  c.globalAlpha = 1
  c.globalCompositeOperation = 'destination-in'
  c.fillStyle = fade
  c.fillRect(0, 0, 600, 235)
}

export default function Landscape({ dark }: { dark: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    draw(ref.current!, dark)
  }, [dark])
  return <canvas aria-hidden="true" ref={ref} className="landscape" />
}
