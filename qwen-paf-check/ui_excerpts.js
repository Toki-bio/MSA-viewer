// ---- genome-view.js lines 91-167 (MSA-viewer commit 5412b1f, branch feat/second-assembly)
    91  // ---- the second assembly (a .paf of B against A) ---------------------------------------------------------------------------
    92  // The PAF that draws assembly B here is made with minimap2 -cx asm5 -c --cs A.fa B.fa > x.paf (the reference first: the
    93  // TARGET columns then name A). paf-parser.js has held every numbering against a hand-computed control; this side only
    94  // matches names and places. As with a BAM, a name is the same apart from case, a 'chr' prefix, a '.version' suffix or M/MT.
    95  async function _genomeParsePaf(file, fai) {
    96      let parsed;
    97      try { parsed = PafParser.parsePAF(await file.text()); }
    98      catch (e) { return { error: `${file.name} could not be read: ${e.message}` }; }
    99      if (!parsed.blocks.length) return { error: `${file.name} holds no alignment. Make it with minimap2 -cx asm5 -c --cs reference.fa assemblyB.fa > ${file.name} (the reference first).` };
   100      const norm = GenomeWindow.normName, tOf = new Map(), differ = [];
   101      for (const e of fai) {
   102          const t = parsed.targets.has(e.name) ? e.name : [...parsed.targets.keys()].find(t => norm(t) === norm(e.name));
   103          if (t === undefined) continue;
   104          if (parsed.targets.get(t) !== e.length) { differ.push(`${e.name}: FASTA ${e.length.toLocaleString()} bp, PAF ${parsed.targets.get(t).toLocaleString()} bp`); continue; }
   105          tOf.set(e.name, t);
   106      }
   107      if (!tOf.size) {
   108          const pafN = [...parsed.targets.keys()], fastaN = fai.map(e => e.name);
   109          return { error: differ.length
   110              ? 'The PAF was made against another assembly: ' + differ.slice(0, 3).join('; ') + (differ.length > 3 ? `; and ${differ.length - 3} more` : '') + '.'
   111              : `No PAF target matches the reference. Reference: ${fastaN.slice(0, 3).join(', ')}; PAF targets: ${pafN.slice(0, 3).join(', ')}${pafN.length > 3 ? ', +' + (pafN.length - 3) + ' more' : ''}. You may have swapped the arguments: minimap2 takes the reference first.` };
   112      }
   113      const byFai = new Map(), faiOf = new Map();
   114      for (const [name, t] of tOf) { byFai.set(name, parsed.byTarget.get(t) || []); faiOf.set(t, name); }
   115      return { file: file.name, blocks: parsed.blocks, byFai, faiOf, queries: parsed.queries, skipped: parsed.skipped };
   116  }
   117  
   118  // A .paf dropped or picked while a genome is open: parsed, checked, and the view rebuilt so the lane rows appear.
   119  async function _genomeLoadPafDropped(file) {
   120      const g = _genome;
   121      if (!g) return;
   122      const p = await _genomeParsePaf(file, g.fai);
   123      if (p.error) { showMessage(p.error, 12000); return; }
   124      g.paf = p;
   125      _genomeShow(g.chrom.name);
   126      _genomeUi(true);   // the B regions button appears only now that a PAF is loaded
   127      const n = p.blocks.length, on = [...p.byFai.keys()].length;
   128      showMessage(`${p.file}: ${n.toLocaleString()} block${n === 1 ? '' : 's'} of assembly B on ${on.toLocaleString()} of ${g.fai.length.toLocaleString()} sequences${p.skipped.length ? `, ${p.skipped.length.toLocaleString()} line${p.skipped.length === 1 ? '' : 's'} skipped (malformed)` : ''}. The toolbar's jump box takes B places now: b1:1,000.`, 7000);
   129  }
   130  
   131  // `b1` or `b1:1,000` (or a range) in the jump box: a place on assembly B, resolved through the PAF's exact CIGAR/cs walk
   132  // (paf-parser.js mapBtoA). Naming a B contig wins over chromosome names, which A-only files never share with B.
   133  // Returns true once it has answered; false lets the chromosome parser go on.
   134  function _pafJump(text) {
   135      const g = _genome, P = g && g.paf;
   136      if (!P) return false;
   137      const t = String(text || '').replace(/,/g, '').trim();
   138      if (!t) return false;
   139      const colon = t.lastIndexOf(':'), name = (colon > 0 ? t.slice(0, colon) : t).trim();
   140      if (!P.queries.has(name)) return false;
   141      if (colon < 0 && /^\d+$/.test(name)) return false;   // a bare number is a position of this chromosome, not a contig
   142      const rest = colon > 0 ? t.slice(colon + 1).trim() : '';
   143      if (!rest) {
   144          // the contig's first PRIMARY block (tp:P), the leftmost; a secondary map of the same stretch would win otherwise
   145          const mine = P.blocks.filter(b => b.qName === name);
   146          const prim = b => { const tp = b.tags.get('tp'); return tp && String(tp.value) === 'P'; };
   147          const block = mine.filter(prim).sort((x, y) => x.tStart - y.tStart)[0] || mine.sort((x, y) => x.tStart - y.tStart)[0];
   148          if (!block) { showMessage(`${name} has no aligned block on this reference.`, 6000); return true; }
   149          const fai = P.faiOf.get(block.tName);
   150          if (fai && fai !== g.chrom.name) _genomeShow(fai);
   151          _readsFit(block.tStart, block.tEnd - 1);
   152          return true;
   153      }
   154      const m = /^([\d\s]+?)(?:\s*(?:-|–|\.\.)\s*([\d\s]+))?$/.exec(rest);
   155      if (!m) { showMessage(`After the colon give positions of ${name}: ${name}:1,000 or ${name}:1,000-2,000.`, 8000); return true; }
   156      const n = x => parseInt(String(x).replace(/\s/g, ''), 10);
   157      let from = n(m[1]) - 1, to = m[2] != null ? n(m[2]) - 1 : from;
   158      if (to < from) [from, to] = [to, from];
   159      const a = PafParser.mapBtoA(P, name, from), b = m[2] != null ? PafParser.mapBtoA(P, name, to) : a;
   160      if (!a.hit) { showMessage(`${name}:${(from + 1).toLocaleString()} is in no aligned block of ${name}: it lies outside what the PAF aligns to the reference.`, 8000); return true; }
   161      const fai = P.faiOf.get(a.tName);
   162      if (fai && fai !== g.chrom.name) _genomeShow(fai);
   163      if (b.hit && b.tName === a.tName && m[2] != null) _readsFit(a.tPos, b.tPos);
   164      else readsGoTo(a.tPos, { sort: false });
   165      return true;
   166  }
   167  

// ---- script.js lines 12116-12125 (MSA-viewer commit 5412b1f, branch feat/second-assembly)
 12116  function _readsFit(from, to) {
 12117      const v = _readsView;
 12118      if (!v) return;
 12119      bamState.focusPos = null;
 12120      const want = (v.w - _READS_NAME_W) / (to - from + 1);
 12121      v.cell = Math.max(_readsMinCell(v), Math.min(_READS_CELL, want));
 12122      _readsSizeSpacer(v);
 12123      if (want > _READS_CELL) _readsCentre((from + to) / 2);
 12124      else { _readsSetLeft((from - bamState.refStart) * v.cell); _readsDraw(); }
 12125  }

// ---- script.js lines 12137-12152 (MSA-viewer commit 5412b1f, branch feat/second-assembly)
 12137  // Blocks of assembly B on the open chromosome (a .paf, minimap2 B aligned to the open reference), in the gene rows'
 12138  // first-fit lanes from their target spans. The view reads target coordinates: the block sits at its PAF target span,
 12139  // and its own B span is in the tooltip and the jump box.
 12140  function _pafLanes() {
 12141      const P = _genome && _genome.paf;
 12142      if (!P) return { blocks: [], h: 0 };
 12143      const blocks = (P.byFai.get(bamState.refName) || []).slice().sort((x, y) => x.tStart - y.tStart || y.tEnd - x.tEnd);
 12144      const ends = [];
 12145      for (const b of blocks) {
 12146          let l = ends.findIndex(e => e <= b.tStart);
 12147          if (l < 0) l = ends.length < _PAF_LANES ? ends.length : _PAF_LANES - 1;
 12148          ends[l] = Math.max(ends[l] || 0, b.tEnd);
 12149          b.lane = l;
 12150      }
 12151      return { blocks, h: ends.length ? ends.length * _PAF_LANE + 4 : 0 };
 12152  }

// ---- script.js lines 12301-12389 (MSA-viewer commit 5412b1f, branch feat/second-assembly)
 12301  // Assembly B: every aligned block a bar in its lane, in the read painter's own vocabulary — the same strand colours as
 12302  // the reads (pink forward, blue reverse), red mismatch letters from the PAF's cs, orange insertion ticks, grey deletion
 12303  // fills — so B's differences from the reference read like a read's. A secondary block sits behind at the reads' MAPQ-0
 12304  // fade. cs and cg both run along the target's forward strand, so one walk through the ops, from tStart, draws any
 12305  // strand without a case split.
 12306  function _readsDrawPaf(v, a, b, X, top) {
 12307      // the track is a pure function of (chromosome, window, zoom, scroll, width, band, mode) - reads streaming in
 12308      // redraw the same geometry many times a fetch, so draw the band once per geometry into an offscreen canvas and blit it
 12309      const { w } = v, dpr = v.dpr || 1;
 12310      const key = (_genome && _genome.chrom ? _genome.chrom.name : '') + '|' + a + '|' + b + '|' + v.cell + '|' + _readsLeft() + '|' + w + '|' + top + '|' + v.pafH + '|' + _readsDisplayMode;
 12311      let layer = v._pafLayer;
 12312      if (!layer || layer.key !== key) {
 12313          layer = v._pafLayer = { key, canv: layer && layer.canv };
 12314          const off = layer.canv || (layer.canv = document.createElement('canvas'));
 12315          off.width = Math.max(1, Math.round((w + 8) * dpr)); off.height = Math.max(1, Math.round((v.pafH + 2) * dpr));
 12316          const octx = off.getContext('2d');
 12317          octx.setTransform(dpr, 0, 0, dpr, 0, 0); octx.translate(4, -top);
 12318          octx.textAlign = 'center'; octx.font = '9px monospace';
 12319          _readsDrawPafNow(octx, v, a, b, X, top);
 12320      }
 12321      v.ctx.drawImage(layer.canv, -4, top, w + 8, v.pafH + 2);
 12322  }
 12323  
 12324  function _readsDrawPafNow(ctx, v, a, b, X, top) {
 12325      const { w } = v, cell = v.cell, sl = _readsLeft(), blocks = v.paf || [];
 12326      ctx.fillStyle = '#fff'; ctx.fillRect(0, top, w, v.pafH);
 12327      ctx.fillStyle = '#ddd'; ctx.fillRect(0, top + v.pafH - 1, w, 1);
 12328      ctx.fillStyle = '#666'; ctx.font = '9px monospace'; ctx.textAlign = 'right';
 12329      ctx.fillText('assembly B', _READS_NAME_W - 4 - sl, top + 7);
 12330      ctx.textAlign = 'center';
 12331      const letters = cell >= _READS_LETTERS, showAll = letters && _readsDisplayMode !== 'diff';
 12332      const refSeq = bamState.refSeq, rb = bamState.refBase || 0, rLo = rb, rHi = rb + refSeq.length;
 12333      for (const blk of blocks) {
 12334          if (blk.tEnd <= a || blk.tStart >= b) continue;
 12335          const y = top + 2 + blk.lane * _PAF_LANE, x0 = Math.max(-4, X(blk.tStart)), x1 = Math.min(w + 4, X(blk.tEnd));
 12336          if (x1 - x0 < 1) continue;   // sub-pixel block (dense PAFs zoomed out): nothing drawable here, skip all of its work
 12337          const tp = blk.tags.get('tp'), sec = tp && String(tp.value) === 'S';
 12338          const [barFill, barEdge] = blk.strand === '+' ? ['#f3d3d6', '#b0606a'] : ['#d3dbf3', '#5a6fb0'];
 12339          ctx.globalAlpha = sec ? 0.35 : 1;
 12340          ctx.fillStyle = barFill; ctx.fillRect(x0, y, Math.max(1, x1 - x0), 10);
 12341          ctx.strokeStyle = barEdge; ctx.lineWidth = 1.5;
 12342          ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.moveTo(x0, y + 10); ctx.lineTo(x1, y + 10); ctx.stroke();
 12343          // the contig's name, on white, where it does not run into the last one in this lane (the gene rows' rule);
 12344          // in a dense PAF a bar too short to hold its own name is a smear of overlapping unreadable text, so name >= 20 px bars
 12345          const name = blk.qName + (sec ? ' (2nd)' : ''), nx = x0 + 2;
 12346          if (x1 - x0 >= 20 && nx >= (v._pafNameEnd?.[blk.lane] || 0) && nx + ctx.measureText(name).width < w) {
 12347              const twN = ctx.measureText(name).width;
 12348              ctx.fillStyle = '#fff'; ctx.fillRect(nx - 1, y, twN + 2, 11);
 12349              ctx.font = '9px sans-serif'; ctx.textAlign = 'left';
 12350              ctx.fillStyle = sec ? '#777' : '#1f3f63'; ctx.fillText(name, nx, y + 5.5);
 12351              ctx.font = '9px monospace'; ctx.textAlign = 'center';
 12352              (v._pafNameEnd || (v._pafNameEnd = []))[blk.lane] = nx + twN + 6;
 12353          }
 12354          ctx.globalAlpha = 1;
 12355          // differences: one walk through cs (or cg, which has no bases) along the target; blocks too narrow to show
 12356          // any glyph inside them (later zooms) draw the bar only, and ops wholly left of the window are stepped over
 12357          if (x1 - x0 < 8) continue;
 12358          let t = blk.tStart;
 12359          const mis = [], ticks = [], dels = [];
 12360          for (const o of blk.cs || blk.cigar || []) {
 12361              const adv = o.op === '+' || o.op === 'I' ? 0 : o.len;   // how far this op moves along the target
 12362              if (adv && t + adv <= a) { t += adv; continue; }        // wholly left of the window: not visible, skip
 12363              if (o.op === ':' || o.op === '=' || o.op === 'M') {
 12364                  if (showAll && refSeq) for (let p = Math.max(t, a, rLo); p < Math.min(t + o.len, b, rHi); p++)
 12365                      mis.push(p, (refSeq[p - rb] || 'N').toUpperCase(), null);
 12366                  t += o.len;
 12367              } else if (o.op === '*' || o.op === 'X') { mis.push(t, o.qry || null, 1); t += o.len; }
 12368              else if (o.op === '+' || o.op === 'I') ticks.push(t);
 12369              else if (o.op === '-' || o.op === 'D') { if (o.len) dels.push([t, t + o.len]); t += o.len; }
 12370              else if (o.op === '~') t += o.len;
 12371              else if (o.op === 'N') dels.push([t, t + o.len]), t += o.len;
 12372          }
 12373          for (const [s, e] of dels) { const d0 = Math.max(X(s), -4), d1 = Math.min(X(e), w + 4); if (d1 > d0) { ctx.fillStyle = '#b0b0b0'; ctx.fillRect(d0, y + 2, Math.max(1, d1 - d0), 8); } }
 12374          ctx.strokeStyle = '#e67e22'; ctx.lineWidth = 1.5;
 12375          for (const p of ticks) { if (p < a || p >= b) continue; const x = X(p); ctx.beginPath(); ctx.moveTo(x, y + 1); ctx.lineTo(x, y + 11); ctx.stroke(); }
 12376          if (!letters) {
 12377              ctx.fillStyle = '#e74c3c';
 12378              for (let i = 0; i < mis.length; i += 3) if (mis[i + 2] !== null) ctx.fillRect(X(mis[i]), y + 2, Math.max(1, cell), 8);
 12379          } else {
 12380              for (let i = 0; i < mis.length; i += 3) {
 12381                  if (mis[i + 1] == null) { ctx.fillStyle = '#e74c3c'; ctx.fillRect(X(mis[i]), y + 2, Math.max(1, cell), 8); continue; }
 12382                  ctx.globalAlpha = mis[i + 2] ? 1 : 0.5;
 12383                  ctx.fillStyle = mis[i + 2] ? '#e74c3c' : baseColorRef(mis[i + 1]);
 12384                  ctx.fillText(mis[i + 1], X(mis[i]) + cell / 2, y + 5.5);
 12385              }
 12386              ctx.globalAlpha = 1;
 12387          }
 12388      }
 12389  }

// ---- script.js lines 12996-13002 (MSA-viewer commit 5412b1f, branch feat/second-assembly)
 12996          }
 12997          const pafTop = vcfTop + v.vcfH;
 12998          if (y >= pafTop && y < pafTop + v.pafH) {
 12999              const lane = Math.floor((y - pafTop - 2) / _PAF_LANE), slack = 3 / v.cell;
 13000              const b = (v.paf || []).find(b => b.lane === lane && b.tStart - slack <= p && p < b.tEnd + slack);
 13001              return b ? { p, pafBlock: b } : null;
 13002          }
