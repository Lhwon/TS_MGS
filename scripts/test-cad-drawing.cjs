/**
 * 파일명: test-cad-drawing.cjs
 * 설명: CAD 도면 분석 검증
 * 작성자: hwlee
 * 작성일자: 2026-12-02
 */
/** CAD 레코드 경계와 큰 프록시 데이터 처리의 회귀 검증 */
const assert = require('node:assert/strict')
const { Readable } = require('node:stream')
const { summarizeCad } = require('../dist-electron/cad-drawing.cjs')

const drawing =
  '{"HEADER":{"INSUNITS":4,"EXTMIN":[0,0,0],"EXTMAX":[12,34,0]},"OBJECTS":[' +
  '{"entity":"MTEXT","text":"Ceiling height 4200mm"},' +
  '{"object":"LAYER","name":"A-WALL"},' +
  '{"entity":"DIMENSION_LINEAR","entmode":2,"act_measurement":4200},' +
  '{"entity":"ACAD_PROXY_ENTITY","data":"' +
  '0'.repeat(200000) +
  '"},' +
  '{"entity":"LINE","start":[0,0,0],"end":[12,34,0]}]}'
const chunks = drawing.match(/.{1,1021}/g)

summarizeCad(Readable.from(chunks))
  .then((summary) => {
    assert.equal(summary.units, 'mm')
    assert.equal(summary.entityCount, 4)
    assert.deepEqual(summary.notes, ['Ceiling height 4200mm'])
    assert.deepEqual(summary.dimensions, [[4200, 1]])
    assert.deepEqual(summary.layers, ['A-WALL'])
    assert.deepEqual(summary.bounds, { min: [0, 0, 0], max: [12, 34, 0] })
    console.log('DWG summary contract and streaming record boundaries passed')
  })
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
