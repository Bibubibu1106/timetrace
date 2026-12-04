// 时光待办 · 多端无冲突云同步与备份引擎 (Gitee 免服务器云同步 + 私有云接口 + 本地备份)
window.TimeTraceSync = (function () {
  const GIST_FILENAME = 'timetrace_todo_sync_v1.json';
  const SHELFLIFE_FILENAME = 'shelflife_keeper_sync_v1.json';
  const SHELFLIFE_CACHE_KEY = 'shelflife_keeper_store_v4';
  const SHELFLIFE_GIST_ID_KEY = 'timetrace_shelflife_gist_id';
  const GITEE_GISTS_API = ['https:/', 'gitee.com', 'api', 'v5', 'gists'].join('/');

  function mergeById(listA, listB) {
    const map = new Map();
    (listA || []).forEach((it) => { if (it && it.id) map.set(it.id, it); });
    (listB || []).forEach((it) => {
      if (!it || !it.id) return;
      const cur = map.get(it.id);
      if (!cur || (Number(it.updatedAt) || 0) >= (Number(cur.updatedAt) || 0)) {
        map.set(it.id, it);
      }
    });
    return Array.from(map.values());
  }

  function mergeStores(localStore, remoteStore) {
    return {
      schemaVersion: 1,
      updatedAt: Date.now(),
      tasks: mergeById(localStore.tasks, remoteStore.tasks),
      categories: mergeById(localStore.categories, remoteStore.categories)
    };
  }

  function encodePairCode(cfg) {
    const payload = JSON.stringify({
      m: cfg.mode,
      t: cfg.giteeToken || '',
      g: cfg.gistId || '',
      u: cfg.serverUrl || '',
      k: cfg.serverToken || ''
    });
    return 'TT1-' + btoa(unescape(encodeURIComponent(payload)));
  }

  function decodePairCode(code) {
    const clean = (code || '').trim();
    if (!clean.startsWith('TT1-') && !clean.startsWith('SL1-')) throw new Error('配对码格式不正确（需以 TT1- 或 SL1- 开头）');
    const obj = JSON.parse(decodeURIComponent(escape(atob(clean.slice(4)))));
    return {
      mode: obj.m || 'gitee',
      giteeToken: obj.t || '',
      gistId: obj.g || '',
      serverUrl: obj.u || '',
      serverToken: obj.k || ''
    };
  }

  function loadShelfLifeCache() {
    try {
      const raw = localStorage.getItem(SHELFLIFE_CACHE_KEY) || localStorage.getItem('shelflife_keeper_store_v3');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.items)) return parsed;
      }
    } catch (e) {}
    return { schemaVersion: 4, updatedAt: 0, items: [], customStorages: [], disabledStorageIds: [] };
  }

  function saveShelfLifeCache(shelfStore) {
    try {
      localStorage.setItem(SHELFLIFE_CACHE_KEY, JSON.stringify(shelfStore));
    } catch (e) {}
    return shelfStore;
  }

  function mergeShelfStores(localShelf, remoteShelf) {
    const l = localShelf || { items: [] };
    const r = remoteShelf || { items: [] };
    return Object.assign({}, r, l, {
      schemaVersion: 4,
      updatedAt: Date.now(),
      customStorages: mergeById(l.customStorages, r.customStorages),
      items: mergeById(l.items, r.items)
    });
  }

  async function syncShelfLifeFromGitee(token, primaryGistId, primaryGistObj) {
    try {
      const targetGistIds = new Set();
      if (primaryGistId) targetGistIds.add(primaryGistId);
      let mergedRemoteShelf = null;

      if (primaryGistObj && primaryGistObj.files && primaryGistObj.files[SHELFLIFE_FILENAME] && primaryGistObj.files[SHELFLIFE_FILENAME].content) {
        try {
          mergedRemoteShelf = JSON.parse(primaryGistObj.files[SHELFLIFE_FILENAME].content);
        } catch (e) {}
      }

      const linkedGistId = localStorage.getItem(SHELFLIFE_GIST_ID_KEY) || '';
      if (linkedGistId && linkedGistId !== primaryGistId) {
        const rRes = await fetch(GITEE_GISTS_API + '/' + encodeURIComponent(linkedGistId) + '?access_token=' + encodeURIComponent(token) + '&_t=' + Date.now());
        if (rRes.ok) {
          const gObj = await rRes.json();
          if (gObj.files && gObj.files[SHELFLIFE_FILENAME] && gObj.files[SHELFLIFE_FILENAME].content) {
            try {
              const otherShelf = JSON.parse(gObj.files[SHELFLIFE_FILENAME].content);
              mergedRemoteShelf = mergedRemoteShelf ? mergeShelfStores(mergedRemoteShelf, otherShelf) : otherShelf;
              targetGistIds.add(linkedGistId);
            } catch (e) {}
          }
        }
      }

      // 同时扫描该令牌下所有含 shelflife_keeper_sync_v1.json 的 Gist，彻底避免新旧 Gist ID 不一致导致不同步
      const listRes = await fetch(GITEE_GISTS_API + '?access_token=' + encodeURIComponent(token) + '&per_page=15&_t=' + Date.now());
      if (listRes.ok) {
        const gists = await listRes.json();
        if (Array.isArray(gists)) {
          for (let i = 0; i < gists.length; i++) {
            const g = gists[i];
            if (g && g.id && g.files && g.files[SHELFLIFE_FILENAME]) {
              targetGistIds.add(g.id);
              localStorage.setItem(SHELFLIFE_GIST_ID_KEY, g.id);
              if (g.id !== primaryGistId && g.id !== linkedGistId) {
                const dRes = await fetch(GITEE_GISTS_API + '/' + encodeURIComponent(g.id) + '?access_token=' + encodeURIComponent(token) + '&_t=' + Date.now());
                if (dRes.ok) {
                  const dObj = await dRes.json();
                  if (dObj.files && dObj.files[SHELFLIFE_FILENAME] && dObj.files[SHELFLIFE_FILENAME].content) {
                    try {
                      const foundShelf = JSON.parse(dObj.files[SHELFLIFE_FILENAME].content);
                      mergedRemoteShelf = mergedRemoteShelf ? mergeShelfStores(mergedRemoteShelf, foundShelf) : foundShelf;
                    } catch (e) {}
                  }
                }
              }
            }
          }
        }
      }

      const localShelf = loadShelfLifeCache();
      if (mergedRemoteShelf || (localShelf && Array.isArray(localShelf.items) && localShelf.items.length > 0)) {
        const finalShelf = mergeShelfStores(localShelf, mergedRemoteShelf || { items: [] });
        saveShelfLifeCache(finalShelf);
        const idsArr = Array.from(targetGistIds);
        for (let i = 0; i < idsArr.length; i++) {
          await fetch(GITEE_GISTS_API + '/' + encodeURIComponent(idsArr[i]), {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json;charset=UTF-8' },
            body: JSON.stringify({
              access_token: token,
              files: { [SHELFLIFE_FILENAME]: { content: JSON.stringify(finalShelf) } }
            })
          });
        }
      }
    } catch (e) {}
  }

  async function updateShelfLifeItemInCloud(cfg, updatedShelfStore) {
    saveShelfLifeCache(updatedShelfStore);
    const token = (cfg && cfg.giteeToken || '').trim();
    if (!token) return;
    const primaryGistId = (cfg && cfg.gistId || '').trim();
    const linkedGistId = (localStorage.getItem(SHELFLIFE_GIST_ID_KEY) || '').trim();
    const targetIds = Array.from(new Set([primaryGistId, linkedGistId].filter(Boolean)));
    if (targetIds.length === 0) return;

    try {
      let merged = updatedShelfStore;
      for (let i = 0; i < targetIds.length; i++) {
        const gid = targetIds[i];
        const getRes = await fetch(GITEE_GISTS_API + '/' + encodeURIComponent(gid) + '?access_token=' + encodeURIComponent(token) + '&_t=' + Date.now());
        if (getRes.ok) {
          const gObj = await getRes.json();
          if (gObj.files && gObj.files[SHELFLIFE_FILENAME] && gObj.files[SHELFLIFE_FILENAME].content) {
            try {
              const remoteShelf = JSON.parse(gObj.files[SHELFLIFE_FILENAME].content);
              merged = mergeShelfStores(merged, remoteShelf);
            } catch (e) {}
          }
        }
      }
      saveShelfLifeCache(merged);
      for (let i = 0; i < targetIds.length; i++) {
        await fetch(GITEE_GISTS_API + '/' + encodeURIComponent(targetIds[i]), {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json;charset=UTF-8' },
          body: JSON.stringify({
            access_token: token,
            files: { [SHELFLIFE_FILENAME]: { content: JSON.stringify(merged) } }
          })
        });
      }
    } catch (e) {}
  }

  async function createGiteeVault(token, initialStore) {
    const cleanToken = (token || '').trim();
    if (!cleanToken) throw new Error('请先填写 Gitee 私人令牌');
    const res = await fetch(GITEE_GISTS_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json;charset=UTF-8' },
      body: JSON.stringify({
        access_token: cleanToken,
        description: 'TimeTrace Todo 多端加密同步库 (请勿手动删除)',
        public: false,
        files: { [GIST_FILENAME]: { content: JSON.stringify(initialStore, null, 2) } }
      })
    });
    if (!res.ok) throw new Error('创建云端同步库失败 (' + res.status + ')，请检查令牌是否勾选 gists 权限');
    const data = await res.json();
    return data.id;
  }

  async function syncGitee(cfg, localStore) {
    const token = (cfg.giteeToken || '').trim();
    const gistId = (cfg.gistId || '').trim();
    if (!token || !gistId) throw new Error('请先完善令牌与同步库 ID，或粘贴配对码');

    const getUrl = GITEE_GISTS_API + '/' + encodeURIComponent(gistId) + '?access_token=' + encodeURIComponent(token) + '&_t=' + Date.now();
    const getRes = await fetch(getUrl);
    if (!getRes.ok) throw new Error('读取云端失败 (' + getRes.status + ')');
    const gistObj = await getRes.json();
    let remoteStore = { tasks: [], categories: [] };
    if (gistObj.files && gistObj.files[GIST_FILENAME] && gistObj.files[GIST_FILENAME].content) {
      try { remoteStore = JSON.parse(gistObj.files[GIST_FILENAME].content); } catch (e) {}
    }

    const merged = mergeStores(localStore, remoteStore);
    const patchRes = await fetch(GITEE_GISTS_API + '/' + encodeURIComponent(gistId), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json;charset=UTF-8' },
      body: JSON.stringify({
        access_token: token,
        files: { [GIST_FILENAME]: { content: JSON.stringify(merged) } }
      })
    });
    if (!patchRes.ok) throw new Error('回写云端失败 (' + patchRes.status + ')');
    await syncShelfLifeFromGitee(token, gistId, gistObj);
    return merged;
  }

  async function syncCustomServer(cfg, localStore) {
    let base = (cfg.serverUrl || '').trim().replace(/\/+$/, '');
    if (!base) throw new Error('请填写私有服务器地址');
    const endpoint = base.endsWith('/api/sync') ? base : base + '/api/sync';
    const headers = { 'Content-Type': 'application/json' };
    if (cfg.serverToken) headers['X-Sync-Token'] = cfg.serverToken.trim();

    const res = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(localStore) });
    if (!res.ok) throw new Error('私有云同步失败 (' + res.status + ')');
    const json = await res.json();
    if (!json.ok || !json.data) throw new Error(json.error || '返回格式异常');
    return mergeStores(localStore, json.data);
  }

  function exportFile(filename, content, mimeType) {
    if (window.AndroidBridge && typeof window.AndroidBridge.saveBackupFile === 'function') {
      const ok = window.AndroidBridge.saveBackupFile(filename, content);
      if (ok) return 'android_downloads';
    }
    const blob = new Blob([content], { type: mimeType || 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 400);
    return 'browser_download';
  }

  function xmlEsc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'
    }[ch]));
  }

  function crc32(bytes) {
    let c = -1;
    for (let i = 0; i < bytes.length; i++) {
      c ^= bytes[i];
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1));
    }
    return (c ^ -1) >>> 0;
  }

  function makeZipBytes(files) {
    const enc = new TextEncoder();
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    files.forEach((f) => {
      const nameBytes = enc.encode(f.name);
      const dataBytes = enc.encode(f.content);
      const crc = crc32(dataBytes);
      const size = dataBytes.length;

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8
      lv.setUint16(8, 0, true);      // STORE (0)
      lv.setUint16(10, 0, true);
      lv.setUint16(12, 0x21, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      localParts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      centralParts.push(ch);
      offset += lh.length + size;
    });

    let centralSize = 0;
    centralParts.forEach((p) => { centralSize += p.length; });

    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + 22;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    localParts.forEach((p) => { out.set(p, pos); pos += p.length; });
    centralParts.forEach((p) => { out.set(p, pos); pos += p.length; });
    out.set(eocd, pos);
    return out;
  }

  function buildXlsxBytes(rows) {
    const sst = [];
    const cols = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'];
    const sheetRowsXml = rows.map((r, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = r.map((val, cIdx) => {
        const sIdx = sst.length;
        sst.push(String(val == null ? '' : val));
        return `<c r="${cols[cIdx] || 'A'}${rowNum}" t="s"><v>${sIdx}</v></c>`;
      }).join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    }).join('');

    const sstXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${sst.length}" uniqueCount="${sst.length}">` +
      sst.map((s) => `<si><t xml:space="preserve">${xmlEsc(s)}</t></si>`).join('') +
      `</sst>`;

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      `<sheetData>${sheetRowsXml}</sheetData>` +
      `</worksheet>`;

    const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
      `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
      `</Types>`;

    const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
      `</Relationships>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>` +
      `</workbook>`;

    const wbRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>` +
      `</Relationships>`;

    return makeZipBytes([
      { name: '[Content_Types].xml', content: contentTypesXml },
      { name: '_rels/.rels', content: relsXml },
      { name: 'xl/workbook.xml', content: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', content: wbRelsXml },
      { name: 'xl/sharedStrings.xml', content: sstXml },
      { name: 'xl/worksheets/sheet1.xml', content: sheetXml }
    ]);
  }

  function exportXlsxFile(filename, rows) {
    const bytes = buildXlsxBytes(rows);
    const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (window.AndroidBridge && typeof window.AndroidBridge.saveBackupBase64 === 'function') {
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const b64 = btoa(bin);
      const ok = window.AndroidBridge.saveBackupBase64(filename, b64, mime);
      if (ok) return 'android_downloads';
    }
    const blob = new Blob([bytes], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 400);
    return 'browser_download';
  }

  return { mergeStores, encodePairCode, decodePairCode, createGiteeVault, syncGitee, syncCustomServer, exportFile, exportXlsxFile, loadShelfLifeCache, saveShelfLifeCache, updateShelfLifeItemInCloud };
})();
