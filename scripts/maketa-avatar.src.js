// Avatar 3D del favicon de Maketa para la cabecera de la landing.
//
// Fuente del bundle `public/maketa-avatar.js`. Para regenerarlo:
//   pnpm add -D three   (solo hace falta para compilar)
//   pnpm dlx esbuild scripts/maketa-avatar.src.js --bundle --minify --format=iife --outfile=public/maketa-avatar.js
//
// Busca `[data-maketa-avatar]`, monta la lámina una vez al entrar en pantalla y se queda
// ensamblada (flota y sigue al cursor). Al pasar el cursor se desmonta y vuelve a montarse.
// Se pausa fuera de pantalla y con la pestaña oculta. Sin WebGL deja el SVG que ya hay dentro.
import {
  Scene, PerspectiveCamera, WebGLRenderer, HemisphereLight, DirectionalLight, Group,
  MeshStandardMaterial, Mesh, Shape, Path, ExtrudeGeometry, Vector3,
} from 'three'

var S = 0.1          // 1 unidad del favicon = 0.1 unidades 3D
var CYCLE = 11
var EXIT = 8.4
var HOLD = 5         // punto del ciclo con la pieza ensamblada

function clamp(v, a, b) { return Math.min(b, Math.max(a, v)) }
function outBack(x) { var c1 = 1.5, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2) }
function inCubic(x) { return x * x * x }

function rrect(path, x, y, w, h, r) {
  var x0 = (x - 16) * S, x1 = (x + w - 16) * S, yt = (16 - y) * S, yb = (16 - y - h) * S, rr = r * S
  path.moveTo(x0 + rr, yb)
  path.lineTo(x1 - rr, yb); path.quadraticCurveTo(x1, yb, x1, yb + rr)
  path.lineTo(x1, yt - rr); path.quadraticCurveTo(x1, yt, x1 - rr, yt)
  path.lineTo(x0 + rr, yt); path.quadraticCurveTo(x0, yt, x0, yt - rr)
  path.lineTo(x0, yb + rr); path.quadraticCurveTo(x0, yb, x0 + rr, yb)
  return path
}

function mount(box) {
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  var small = window.matchMedia('(max-width: 640px)').matches
  var size = box.clientWidth || 120

  var renderer
  try {
    renderer = new WebGLRenderer({ antialias: !small, alpha: true, powerPreference: 'low-power' })
  } catch (e) { return }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, small ? 1.5 : 2))
  renderer.setClearColor(0x000000, 0)
  renderer.setSize(size, size, false)
  var cv = renderer.domElement
  cv.className = 'avatar3d__canvas'
  box.appendChild(cv)

  var scene = new Scene()
  var camera = new PerspectiveCamera(30, 1, 0.1, 50)
  camera.position.set(0, 0, 8.2)

  // Desde three r155 las luces no se escalan por π: se compensa aquí.
  var P = Math.PI
  scene.add(new HemisphereLight(0xffffff, 0x8a9be0, 0.55 * P))
  var key = new DirectionalLight(0xffffff, 0.8 * P); key.position.set(2.5, 3.5, 5); scene.add(key)
  var rim = new DirectionalLight(0x8fa3ff, 0.5 * P); rim.position.set(-3, 1, -3); scene.add(rim)

  var avatar = new Group()
  scene.add(avatar)

  var matBlue = new MeshStandardMaterial({ color: 0x3b53d6, roughness: 0.5, metalness: 0.05 })
  var matWhite = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.38 })
  var matGhost = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, transparent: true, opacity: 0.5 })
  var V = function (x, y, z) { return new Vector3(x, y, z) }

  var specs = [
    { x: 0, y: 0, w: 32, h: 32, r: 7, depth: 0.3, z: 0, mat: matBlue,
      from: V(0, 0, -5), rot: V(0.4, 2.8, 0), a: 0, d: 1.1, exit: 0.48 },
    { x: 6, y: 5.5, w: 20, h: 21, r: 3.5, depth: 0.12, z: 0.33, mat: matWhite,
      hole: { x: 8, y: 7.5, w: 16, h: 17, r: 1.5 },
      from: V(-2.6, 1.6, 2.2), rot: V(0.3, -0.6, -0.9), a: 0.7, d: 1.0, exit: 0.36 },
    { x: 10, y: 9.5, w: 12, h: 4, r: 1, depth: 0.2, z: 0.33, mat: matWhite,
      from: V(0, 2.8, 2.6), rot: V(-0.9, 0, 0.2), a: 1.4, d: 0.9, exit: 0.24 },
    { x: 10, y: 16, w: 5.5, h: 6.5, r: 1, depth: 0.2, z: 0.33, mat: matWhite,
      from: V(-2.8, -1.8, 2.6), rot: V(0.5, 0.9, 0.8), a: 1.9, d: 0.9, exit: 0.12 },
    { x: 17.5, y: 16, w: 4.5, h: 6.5, r: 1, depth: 0.2, z: 0.33, mat: matGhost,
      from: V(2.9, -1.9, 2.8), rot: V(-0.4, -0.9, -0.8), a: 2.4, d: 0.9, exit: 0,
      hover: V(0.15, 0, 1.1) },
  ]

  var pieces = specs.map(function (s) {
    var shape = rrect(new Shape(), s.x, s.y, s.w, s.h, s.r)
    if (s.hole) shape.holes.push(rrect(new Path(), s.hole.x, s.hole.y, s.hole.w, s.hole.h, s.hole.r))
    var geo = new ExtrudeGeometry(shape, {
      depth: s.depth, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025,
      bevelOffset: -0.025, bevelSegments: small ? 2 : 3, curveSegments: small ? 6 : 10,
    })
    var cx = (s.x + s.w / 2 - 16) * S, cy = (16 - s.y - s.h / 2) * S
    geo.translate(-cx, -cy, 0)
    var mesh = new Mesh(geo, s.mat)
    mesh.position.set(cx, cy, s.z - 0.3)
    avatar.add(mesh)
    return { mesh: mesh, rest: mesh.position.clone(), from: s.from, rot: s.rot, a: s.a, d: s.d, exit: s.exit, hover: s.hover }
  })

  var tmp = new Vector3()
  function pose(u) {
    for (var i = 0; i < pieces.length; i++) {
      var p = pieces[i]
      var q = inCubic(clamp((u - EXIT - p.exit) / 0.8, 0, 1))
      var k
      tmp.set(0, 0, 0)
      if (p.hover) {
        var e1 = outBack(clamp((u - p.a) / p.d, 0, 1))
        var dd = outBack(clamp((u - 3.9) / 0.55, 0, 1))
        tmp.copy(p.from).multiplyScalar(1 - e1).addScaledVector(p.hover, e1 * (1 - dd))
        tmp.multiplyScalar(1 - q).addScaledVector(p.from, q)
        k = e1 * (1 - q)
      } else {
        var e = outBack(clamp((u - p.a) / p.d, 0, 1))
        k = e * (1 - q)
        tmp.copy(p.from).multiplyScalar(1 - k)
      }
      p.mesh.position.set(p.rest.x + tmp.x, p.rest.y + tmp.y, p.rest.z + tmp.z)
      p.mesh.rotation.set(p.rot.x * (1 - k), p.rot.y * (1 - k), p.rot.z * (1 - k))
      p.mesh.scale.setScalar(Math.max(0.001, k))
      p.mesh.visible = k > 0.002
    }
  }

  // ----- estado -----
  var clock = reduce ? HOLD : 0
  var playing = !reduce
  var onScreen = false
  var last = performance.now()
  var timeAll = 0
  var target = { x: 0, y: 0 }, cur = { x: 0, y: 0 }

  window.addEventListener('pointermove', function (e) {
    var r = box.getBoundingClientRect()
    target.x = clamp((e.clientX - (r.left + r.width / 2)) / 400, -1, 1)
    target.y = clamp((e.clientY - (r.top + r.height / 2)) / 400, -1, 1)
  }, { passive: true })
  box.addEventListener('pointerenter', function () {
    if (!reduce && !playing) { clock = EXIT; playing = true }
  })

  function frame(now) {
    requestAnimationFrame(frame)
    var dt = Math.min(0.05, (now - last) / 1000)
    last = now
    if (!onScreen || document.hidden) return

    if (playing) {
      clock += dt
      if (clock >= CYCLE) clock = 0
      if (clock >= HOLD && clock < EXIT) { clock = HOLD; playing = false }
    }
    timeAll += dt
    pose(clock)

    cur.x += (target.x - cur.x) * Math.min(1, dt * 5)
    cur.y += (target.y - cur.y) * Math.min(1, dt * 5)
    var sway = reduce ? 0 : 1
    avatar.rotation.y = cur.x * 0.5 + Math.sin(timeAll * 0.6) * 0.22 * sway
    avatar.rotation.x = -0.18 + cur.y * 0.3 + Math.sin(timeAll * 0.5) * 0.05 * sway
    avatar.position.y = Math.sin(timeAll * 1.3) * 0.06 * sway
    renderer.render(scene, camera)
  }

  pose(clock)
  renderer.render(scene, camera)
  box.classList.add('is-3d')          // oculta el SVG de respaldo
  requestAnimationFrame(frame)

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (en) { onScreen = en[0].isIntersecting }, { threshold: 0.01 }).observe(box)
  } else { onScreen = true }

  if ('ResizeObserver' in window) {
    new ResizeObserver(function () {
      var w = box.clientWidth
      if (w > 0) renderer.setSize(w, w, false)
    }).observe(box)
  }
}

var boxes = document.querySelectorAll('[data-maketa-avatar]')
for (var i = 0; i < boxes.length; i++) mount(boxes[i])
