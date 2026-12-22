import { readFileSync, writeFileSync } from 'node:fs'
const here = new URL('.', import.meta.url)
const names = ['troffer.glb', 'vent.glb', 'outlet.glb', 'sprinkler.glb', 'carpet/albedo.jpg', 'carpet/normal.jpg', 'hum.wav', 'step.wav', 'click.wav', 'thud.wav', 'air.wav']
const assets = Object.fromEntries(names.map((n) => [n, readFileSync(new URL('assets/' + n, here)).toString('base64')]))
const skill = readFileSync(new URL('recipes.js', here), 'utf8')
const page = readFileSync(new URL('level.html', here), 'utf8').replace('/*ASSETS*/{}', () => JSON.stringify(assets)).replace('/*RECIPES*/', () => skill)
writeFileSync(new URL('index.html', here), page)
console.log('index.html', (page.length / 1048576).toFixed(2), 'MB')
