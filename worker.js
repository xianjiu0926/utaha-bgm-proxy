/**
 * 诗羽 / 洛托姆自配音源播放器 · 私人代理（Cloudflare Worker）
 * 支持平台：网易云音乐 / QQ音乐 / 酷我音乐 / 酷狗音乐
 * 安全说明：仅转发上述四家官方音乐域名，不会作为开放代理被他人滥用。
 */
export default {
  async fetch(request) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-Music-Cookie',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const jsonResp = (obj, status = 200) =>
      new Response(JSON.stringify(obj), {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
      });

    const textResp = (text, status = 200) =>
      new Response(text, {
        status,
        headers: { ...corsHeaders, 'Content-Type': 'application/json; charset=utf-8' },
      });

    const toHttps = u => String(u || '').trim().replace(/^http:\/\//i, 'https://');

    try {
      const url = new URL(request.url);
      const path = url.pathname.replace(/\/+$/, '') || '/';
      const param = key => url.searchParams.get(key) || '';

      const WORKER_VERSION = '1.0.0';

      // 健康检查
      if (path === '/' || path === '/ping') {
        return jsonResp({
          ok: true,
          service: 'utaha-bgm-proxy',
          workerVersion: WORKER_VERSION,
          platforms: ['netease', 'qq', 'kuwo', 'kugou'],
        });
      }

      // 音频流中转（解决 QQ/酷我/酷狗 CDN 的 HTTP 混合内容、证书与 Referer 防盗链拦截，支持 Range 拖动进度）
      if (path === '/stream') {
        const target = param('url');
        const refMap = {
          qq: 'https://y.qq.com/',
          netease: 'https://music.163.com/',
          kuwo: 'https://www.kuwo.cn/',
          kugou: 'https://www.kugou.com/',
        };
        if (!target) return jsonResp({ error: 'Missing url' }, 400);
        let parsedTarget;
        try {
          parsedTarget = new URL(target);
        } catch (_) {
          return jsonResp({ error: 'Invalid url' }, 400);
        }
        if (!/(?:qqmusic\.qq\.com|tc\.qq\.com|music\.126\.net|kuwo\.cn|kugou\.com)$/i.test(parsedTarget.hostname)) {
          return jsonResp({ error: 'Host not allowed' }, 403);
        }
        const upstreamHeaders = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Referer: refMap[param('ref')] || 'https://y.qq.com/',
        };
        const range = request.headers.get('Range');
        if (range) upstreamHeaders.Range = range;
        const upstream = await fetch(parsedTarget.toString(), { headers: upstreamHeaders });
        const outHeaders = new Headers(corsHeaders);
        for (const hk of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag']) {
          const hv = upstream.headers.get(hk);
          if (hv) outHeaders.set(hk, hv);
        }
        if (!outHeaders.has('accept-ranges')) outHeaders.set('accept-ranges', 'bytes');
        return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
      }

      // 读取 Cookie（优先 POST JSON body，兼容 query / header）
      let cookie = param('cookie') || request.headers.get('X-Music-Cookie') || '';
      if (request.method === 'POST') {
        try {
          const body = JSON.parse(await request.text());
          if (body && body.cookie) cookie = String(body.cookie);
        } catch (_) {}
      }

      const UA =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

      const buildHeaders = (origin, extra = {}) => {
        const h = {
          'User-Agent': UA,
          Referer: `${origin}/`,
          Origin: origin,
          'X-Real-IP': '211.161.244.70',
          'X-Forwarded-For': '211.161.244.70',
          ...extra,
        };
        if (cookie) h.Cookie = cookie;
        return h;
      };

      // ==================== 1. 网易云音乐 ====================
      if (path.startsWith('/netease/') || path === '/song-url') {
        const headers = buildHeaders('https://music.163.com');

        if (path === '/netease/search') {
          const kw = param('keywords') || param('s');
          const limit = param('limit') || '12';
          const r1 = await fetch(
            `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(kw)}&type=1&limit=${encodeURIComponent(limit)}`,
            { headers }
          );
          const t1 = await r1.text();
          if (r1.ok && t1.includes('"songs"')) {
            return textResp(t1, 200);
          }
          const r2 = await fetch(
            `https://music.163.com/api/search/get/web?s=${encodeURIComponent(kw)}&type=1&limit=${encodeURIComponent(limit)}`,
            { headers }
          );
          return textResp(await r2.text(), r2.status);
        }

        if (path === '/netease/url' || path === '/song-url') {
          const id = param('id');
          const br = param('br') || '320000';
          const r = await fetch(
            `https://music.163.com/api/song/enhance/player/url?ids=[${encodeURIComponent(id)}]&br=${encodeURIComponent(br)}`,
            { headers }
          );
          return textResp(await r.text(), r.status);
        }

        if (path === '/netease/lyric') {
          const id = param('id');
          const r = await fetch(
            `https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=1&tv=1&yv=1&rv=1`,
            { headers }
          );
          return textResp(await r.text(), r.status);
        }

        if (path === '/netease/chorus') {
          const id = param('id');
          const r = await fetch(
            `https://music.163.com/api/song/chorus?ids=[${encodeURIComponent(id)}]`,
            { headers }
          );
          const d = await r.json().catch(() => ({}));
          const item = Array.isArray(d?.chorus) ? d.chorus[0] : null;
          const startSec = item && Number(item.startTime) > 0 ? Math.round(Number(item.startTime) / 1000) : 0;
          const endSec = item && Number(item.endTime) > 0 ? Math.round(Number(item.endTime) / 1000) : 0;
          return jsonResp({ code: startSec > 0 ? 0 : -1, startSec, endSec });
        }

        if (path === '/netease/probe') {
          const id = param('id');
          const safeJson = async u => {
            try {
              const r = await fetch(u, { headers });
              return { status: r.status, data: await r.json().catch(() => null) };
            } catch (e) {
              return { status: 0, error: String(e) };
            }
          };
          const [lrcR, detR, chorusR, cmtR, simiR] = await Promise.all([
            safeJson(`https://music.163.com/api/song/lyric?id=${encodeURIComponent(id)}&lv=1&tv=1&yv=1&rv=1`),
            safeJson(`https://music.163.com/api/song/detail?ids=[${encodeURIComponent(id)}]`),
            safeJson(`https://music.163.com/api/song/chorus?ids=[${encodeURIComponent(id)}]`),
            safeJson(`https://music.163.com/api/v1/resource/comments/R_SO_4_${encodeURIComponent(id)}?limit=3&offset=0`),
            safeJson(`https://music.163.com/api/v1/discovery/simiSong?id=${encodeURIComponent(id)}`),
          ]);
          const lrc = lrcR.data || {};
          const song = detR.data?.songs?.[0] || {};
          const hotCmts = (cmtR.data?.hotComments || []).slice(0, 2).map(c => ({
            user: c?.user?.nickname || '',
            likes: c?.likedCount || 0,
            content: String(c?.content || '').slice(0, 80),
          }));
          const simi = (simiR.data?.songs || []).slice(0, 3).map(s => `${s.name} - ${(s.artists || []).map(a => a.name).join('/')}`);
          return jsonResp({
            platform: 'netease',
            id,
            lyrics: {
              hasLrc: Boolean(lrc?.lrc?.lyric),
              hasTrans: Boolean(lrc?.tlyric?.lyric),
              hasYrc: Boolean(lrc?.yrc?.lyric),
              hasRoma: Boolean(lrc?.romalrc?.lyric),
              yrcSample: String(lrc?.yrc?.lyric || '').split(/\r?\n/).slice(0, 4),
              romaSample: String(lrc?.romalrc?.lyric || '').split(/\r?\n/).slice(0, 4),
            },
            meta: {
              name: song.name || '',
              album: song.album?.name || song.al?.name || '',
              fee: song.fee,
              durationMs: song.duration || song.dt || 0,
              hasH: Boolean(song.hMusic || song.h),
              hasSQ: Boolean(song.sqMusic || song.sq),
              hasHR: Boolean(song.hr),
              cover: song.album?.picUrl || song.al?.picUrl || '',
            },
            chorus: chorusR.data?.chorus || chorusR.data || null,
            hotComments: hotCmts,
            simiSongs: simi,
          });
        }
      }

      // ==================== 2. QQ 音乐 ====================
      if (path.startsWith('/qq/')) {
        const headers = buildHeaders('https://y.qq.com', {
          'Content-Type': 'application/json; charset=utf-8',
        });
        const uinMatch = cookie.match(/(?:^|;\s*)(?:uin|p_uin|wxuin)=o?(\d+)/i);
        const uin = (uinMatch ? uinMatch[1].replace(/^0+/, '') : '') || '0';
        const comm = { ct: 24, cv: 0, uin: Number(uin) || 0 };

        const postMusicu = async payload => {
          const resp = await fetch('https://u.y.qq.com/cgi-bin/musicu.fcg', {
            method: 'POST',
            headers,
            body: JSON.stringify(payload),
          });
          return resp.json().catch(() => ({}));
        };

        if (path === '/qq/search') {
          const kw = param('keywords') || param('key');
          const limit = Number(param('limit') || 12);

          const d1 = await postMusicu({
            comm,
            req_0: {
              module: 'music.search.SearchCgiService',
              method: 'DoSearchForQQMusicDesktop',
              param: { query: kw, page_num: 1, num_per_page: limit, search_type: 0 },
            },
          });

          const rawQqList = d1?.req_0?.data?.body?.song?.list || [];
          let list = rawQqList
            .map(s => {
              const pmid = (s.album && (s.album.pmid || s.album.mid)) || '';
              const originType = (s.tag === 11 || s.is_original === 1 || s.original === 1) ? 1 : (s.tag === 10 ? 2 : 0);
              return {
                id: s.mid || '',
                name: s.name || s.title || '',
                singer: (s.singer || []).map(a => a && a.name).filter(Boolean),
                cover: pmid ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${pmid}.jpg` : '',
                originType,
              };
            })
            .filter(x => x.id);

          if (!list.length) {
            const r2 = await fetch(
              `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${encodeURIComponent(kw)}&format=json&p=1&n=${limit}&cr=1`,
              { headers }
            );
            const d2 = await r2.json().catch(() => ({}));
            list = (d2?.data?.song?.list || [])
              .map(s => ({
                id: s.songmid || s.mid || '',
                name: s.songname || s.name || '',
                singer: (s.singer || []).map(a => a && a.name).filter(Boolean),
                cover: s.albummid ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${s.albummid}.jpg` : '',
              }))
              .filter(x => x.id);
          }

          if (param('debug') === '1') {
            return jsonResp({ code: 0, data: list.slice(0, 5), rawFirst3: rawQqList.slice(0, 3) });
          }
          return jsonResp({ code: 0, data: list });
        }

        if (path === '/qq/url') {
          const mid = param('id');
          const quality = (param('type') || '320').toLowerCase();

          // 1) 单次合并请求：同时获取真实 media_mid（解决 songmid != media_mid 导致 CDN 404）以及官方默认有效 purl
          const initData = await postMusicu({
            comm,
            req_detail: {
              module: 'music.pf_song_detail_svr',
              method: 'get_song_detail_yqq',
              param: { song_mid: mid, song_type: 0 },
            },
            req_default: {
              module: 'vkey.GetVkeyServer',
              method: 'CgiGetVkey',
              param: { guid: '10000', songmid: [mid], songtype: [0], uin, loginflag: 1, platform: '20' },
            },
          });

          const fileInfo = initData?.req_detail?.data?.track_info?.file || {};
          const mediaMid = fileInfo.media_mid || mid;

          const pickSip = vkeyData => {
            const sips = Array.isArray(vkeyData?.sip) ? vkeyData.sip.filter(s => s && s.startsWith('http')) : [];
            return (
              sips.find(s => /isure\.stream\.qqmusic\.qq\.com/i.test(s)) ||
              sips.find(s => /dl\.stream\.qqmusic\.qq\.com/i.test(s)) ||
              sips[0] ||
              'http://isure.stream.qqmusic.qq.com/'
            );
          };

          const probeAudioOk = async rawUrl => {
            try {
              const pr = await fetch(rawUrl, {
                headers: { 'User-Agent': UA, Referer: 'https://y.qq.com/', Range: 'bytes=0-1' },
              });
              return pr.status === 200 || pr.status === 206;
            } catch (_) {
              return false;
            }
          };

          const wrapStream = rawAudioUrl => ({
            code: 0,
            url: `${url.origin}/stream?ref=qq&url=${encodeURIComponent(rawAudioUrl)}`,
            rawUrl: rawAudioUrl,
          });

          // 2) 按期望音质用真实 media_mid 尝试高音质文件，并探活确认不是 404
          const chorusStart = Number(fileInfo.try_begin) > 0 ? Math.round(Number(fileInfo.try_begin) / 1000) : 0;
          const tryFiles = [];
          if (quality === 'flac' && (!fileInfo.size_flac || fileInfo.size_flac > 0)) {
            tryFiles.push(`F000${mediaMid}.flac`);
          }
          if ((quality === 'flac' || quality === '320') && (!fileInfo.size_320mp3 || fileInfo.size_320mp3 > 0)) {
            tryFiles.push(`M800${mediaMid}.mp3`);
          }
          tryFiles.push(`M500${mediaMid}.mp3`);

          for (const fn of tryFiles) {
            const d = await postMusicu({
              comm,
              req_0: {
                module: 'vkey.GetVkeyServer',
                method: 'CgiGetVkey',
                param: { guid: '10000', songmid: [mid], songtype: [0], filename: [fn], uin, loginflag: 1, platform: '20' },
              },
            });
            const vData = d?.req_0?.data;
            const info = vData?.midurlinfo?.[0];
            if (info && info.purl) {
              const rawAudioUrl = pickSip(vData) + info.purl;
              if (await probeAudioOk(rawAudioUrl)) {
                return jsonResp({ ...wrapStream(rawAudioUrl), chorusStart });
              }
            }
          }

          // 3) 兜底使用官方不指定 filename 返回的保底 purl（QQ 服务端自动匹配真实文件）
          const defData = initData?.req_default?.data;
          const defInfo = defData?.midurlinfo?.[0];
          if (defInfo && defInfo.purl) {
            return jsonResp({ ...wrapStream(pickSip(defData) + defInfo.purl), chorusStart });
          }
          return jsonResp({ code: -1, url: '' });
        }

        if (path === '/qq/lyric') {
          const mid = param('id');
          const decodeHtml = s =>
            String(s || '')
              .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
              .replace(/&apos;/g, "'")
              .replace(/&quot;/g, '"')
              .replace(/&lt;/g, '<')
              .replace(/&gt;/g, '>')
              .replace(/&amp;/g, '&');
          const decodeB64Utf8 = s => {
            const raw = String(s || '').trim();
            if (!raw) return '';
            if (raw.includes('[00:') || raw.includes('&#58;')) return decodeHtml(raw);
            try {
              const bin = atob(raw.replace(/\s+/g, ''));
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              return decodeHtml(new TextDecoder('utf-8').decode(bytes));
            } catch (_) {
              return decodeHtml(raw);
            }
          };
          const cleanTrans = s =>
            String(s || '')
              .split(/\r?\n/)
              .filter(line => !/^(\[\d{1,2}:\d{2}(?:\.\d{1,3})?\])+\s*\/\/\s*$/.test(line.trim()))
              .join('\n');

          const r = await fetch(
            `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${encodeURIComponent(mid)}&g_tk=5381&format=json&inCharset=utf8&outCharset=utf-8&nobase64=0`,
            { headers }
          );
          const d = await r.json().catch(() => ({}));
          let lyric = decodeB64Utf8(d.lyric);
          let trans = cleanTrans(decodeB64Utf8(d.trans));

          // 若旧接口未返回译文，走新版 musicu GetPlayLyricInfo 兜底拉取译文
          if (!trans || !lyric) {
            const d2 = await postMusicu({
              comm,
              req_0: {
                module: 'music.musichallSong.PlayLyricInfo',
                method: 'GetPlayLyricInfo',
                param: { songMID: mid, trans: 1, roma: 0, lrc_t: 0, crypt: 0, trans_t: 0, roma_t: 0 },
              },
            });
            const info2 = d2?.req_0?.data || {};
            if (!lyric && info2.lyric) lyric = decodeB64Utf8(info2.lyric);
            if (!trans && info2.trans) trans = cleanTrans(decodeB64Utf8(info2.trans));
          }

          return jsonResp({ code: 0, lyric, trans });
        }

        if (path === '/qq/probe') {
          const mid = param('id');
          const decodeB64 = s => {
            const raw = String(s || '').trim();
            if (!raw) return '';
            if (raw.includes('[00:') || raw.includes('<QrcInfos>')) return raw;
            try {
              const bin = atob(raw.replace(/\s+/g, ''));
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              return new TextDecoder('utf-8').decode(bytes);
            } catch (_) {
              return raw;
            }
          };
          const [lrcRes, detRes] = await Promise.all([
            postMusicu({
              comm,
              req_0: {
                module: 'music.musichallSong.PlayLyricInfo',
                method: 'GetPlayLyricInfo',
                param: { songMID: mid, trans: 1, roma: 1, qrc: 1, lrc_t: 0, crypt: 0, trans_t: 0, roma_t: 0, qrc_t: 0 },
              },
            }),
            postMusicu({
              comm,
              req_0: {
                module: 'music.pf_song_detail_svr',
                method: 'get_song_detail_yqq',
                param: { song_mid: mid, song_type: 0 },
              },
            }),
          ]);
          const lInfo = lrcRes?.req_0?.data || {};
          const dInfo = detRes?.req_0?.data || {};
          const track = dInfo?.track_info || {};
          const lrcTxt = decodeB64(lInfo.lyric);
          const transTxt = decodeB64(lInfo.trans);
          const romaTxt = decodeB64(lInfo.roma);
          const qrcRaw = String(lInfo.qrc || '');
          const qrcDecoded = qrcRaw ? decodeB64(qrcRaw) : '';
          const qrcLooksPlain = qrcDecoded.includes('[') || qrcDecoded.includes('<QrcInfos>');
          const pmid = track?.album?.pmid || track?.album?.mid || '';
          let cover800Ok = false;
          if (pmid) {
            try {
              const cr = await fetch(`https://y.gtimg.cn/music/photo_new/T002R800x800M000${pmid}.jpg`, { method: 'HEAD' });
              cover800Ok = cr.ok;
            } catch (_) {}
          }
          return jsonResp({
            platform: 'qq',
            id: mid,
            lyrics: {
              hasLrc: Boolean(lrcTxt),
              hasTrans: Boolean(transTxt),
              hasRoma: Boolean(romaTxt),
              romaSample: romaTxt.split(/\r?\n/).slice(0, 4),
              hasQrcRaw: Boolean(qrcRaw),
              qrcLen: qrcRaw.length,
              qrcLooksPlain,
              qrcSample: (qrcLooksPlain ? qrcDecoded : qrcRaw).slice(0, 220),
            },
            meta: {
              name: track.name || '',
              album: track?.album?.name || '',
              pubTime: track.time_public || '',
              interval: track.interval || 0,
              payplay: track?.pay?.pay_play ?? track?.pay?.payplay ?? null,
              sizeFlac: track?.file?.size_flac || 0,
              size320: track?.file?.size_320mp3 || 0,
              cover800Ok,
            },
            chorusProbe: {
              trackKeys: Object.keys(track),
              fileKeys: Object.keys(track?.file || {}),
              tryBegin: track?.file?.try_begin ?? track?.try_begin ?? null,
              tryEnd: track?.file?.try_end ?? track?.try_end ?? null,
              sizeTry: track?.file?.size_try ?? null,
              chorusField: track?.chorus ?? dInfo?.chorus ?? null,
              ksong: track?.ksong ?? null,
              extras: Object.fromEntries(
                Object.entries(track).filter(([k]) => /chorus|climax|high|try|seg|clip|start|end|time/i.test(k))
              ),
            },
          });
        }
      }

      // ==================== 3. 酷我音乐 ====================
      if (path.startsWith('/kuwo/')) {
        const headers = buildHeaders('https://www.kuwo.cn');

        if (path === '/kuwo/search') {
          const kw = param('keywords') || param('key');
          const limit = Number(param('limit') || 12);
          const r = await fetch(
            `https://search.kuwo.cn/r.s?client=kt&all=${encodeURIComponent(kw)}&pn=0&rn=${limit}&uid=0&ver=kwplayer_ar_9.9.9.9&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1`,
            { headers }
          );
          const d = await r.json().catch(() => ({}));
          const list = (d?.abslist || [])
            .map(s => {
              const rid = String(s.MUSICRID || s.DC_TARGETID || '').replace(/^MUSIC_/i, '');
              const cover =
                s.hts_MVPIC ||
                (s.web_albumpic_short ? `https://img2.kuwo.cn/star/albumcover/${s.web_albumpic_short}` : '');
              return {
                id: rid,
                name: s.NAME || s.SONGNAME || '',
                artist: s.ARTIST ? [s.ARTIST] : [],
                cover,
              };
            })
            .filter(x => x.id);
          return jsonResp({ code: 0, data: list });
        }

        if (path === '/kuwo/url') {
          const rid = param('id').replace(/^MUSIC_/i, '');
          const br = param('br') || '320kmp3';

          const r1 = await fetch(
            `https://antiserver.kuwo.cn/anti.s?type=convert_url3&rid=${encodeURIComponent(rid)}&format=mp3&br=${encodeURIComponent(br)}`,
            { headers }
          );
          const d1 = await r1.json().catch(() => ({}));
          if (d1 && d1.url) {
            return jsonResp({ code: 0, url: `${url.origin}/stream?ref=kuwo&url=${encodeURIComponent(d1.url)}` });
          }

          const r2 = await fetch(
            `https://www.kuwo.cn/api/v1/www/music/playUrl?mid=${encodeURIComponent(rid)}&type=music&httpsStatus=1&br=${encodeURIComponent(br)}`,
            { headers }
          );
          const d2 = await r2.json().catch(() => ({}));
          const u2 = d2?.data?.url || '';
          return jsonResp({ code: u2 ? 0 : -1, url: u2 ? `${url.origin}/stream?ref=kuwo&url=${encodeURIComponent(u2)}` : '' });
        }

        if (path === '/kuwo/lyric') {
          const rid = param('id').replace(/^MUSIC_/i, '');
          const r = await fetch(
            `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(rid)}&httpsStatus=1`,
            { headers }
          );
          const d = await r.json().catch(() => ({}));
          const lyric = (d?.data?.lrclist || [])
            .map(x => {
              const t = Number(x.time || 0);
              const mm = String(Math.floor(t / 60)).padStart(2, '0');
              const ss = (t % 60).toFixed(2).padStart(5, '0');
              return `[${mm}:${ss}]${x.lineLyric || ''}`;
            })
            .join('\n');
          return jsonResp({ code: 0, lyric });
        }

        if (path === '/kuwo/probe') {
          const rid = param('id');
          const safeJson = async u => {
            try {
              const r = await fetch(u, { headers });
              return { status: r.status, data: await r.json().catch(() => null) };
            } catch (e) {
              return { status: 0, error: String(e) };
            }
          };
          const [lrcR, infoR] = await Promise.all([
            safeJson(`https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(rid)}&httpsStatus=1&reqId=1`),
            safeJson(`https://www.kuwo.cn/api/www/music/musicInfo?mid=${encodeURIComponent(rid)}&httpsStatus=1`),
          ]);
          const lrclist = lrcR.data?.data?.lrclist || [];
          const sInfo = lrcR.data?.data?.songinfo || {};
          const mInfo = infoR.data?.data || {};
          return jsonResp({
            platform: 'kuwo',
            id: rid,
            lyrics: {
              lineCount: lrclist.length,
              sample: lrclist.slice(0, 4),
              lrcDataKeys: Object.keys(lrcR.data?.data || {}),
            },
            songinfoKeys: Object.keys(sInfo),
            songinfoMeta: {
              songName: sInfo.songName || mInfo.name || '',
              artist: sInfo.artist || mInfo.artist || '',
              album: sInfo.album || mInfo.album || '',
              duration: sInfo.duration || mInfo.duration || 0,
              pic: sInfo.pic || mInfo.pic || '',
              hasLossless: mInfo.hasLossless ?? null,
              isListenFee: mInfo.isListenFee ?? null,
              chorusExtras: Object.fromEntries(
                Object.entries({ ...sInfo, ...mInfo }).filter(([k]) => /chorus|climax|high|try|clip|part|free|vip|fee|bit|lossless|format/i.test(k))
              ),
            },
          });
        }
      }

      // ==================== 4. 酷狗音乐 ====================
      if (path.startsWith('/kugou/')) {
        const headers = buildHeaders('https://www.kugou.com');
        const stripEm = s => String(s || '').replace(/<\/?em>/gi, '').trim();
        const KG_SALT = 'NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt';

        // 纯 JS MD5（用于酷狗网页端 complexsearch 与 play/songinfo 官方签名）
        const md5Hex = str => {
          const bytes = new TextEncoder().encode(str);
          const n = bytes.length;
          const words = new Int32Array((((n + 8) >> 6) + 1) * 16);
          for (let i = 0; i < n; i++) words[i >> 2] |= bytes[i] << ((i % 4) * 8);
          words[n >> 2] |= 0x80 << ((n % 4) * 8);
          words[words.length - 2] = n * 8;
          let a = 0x67452301, b = 0xefcdab89, c = 0x98badcfe, d = 0x10325476;
          const s = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
          const K = new Int32Array(64);
          for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) | 0;
          for (let i = 0; i < words.length; i += 16) {
            let A = a, B = b, C = c, D = d;
            for (let j = 0; j < 64; j++) {
              let f, g;
              if (j < 16) { f = (B & C) | (~B & D); g = j; }
              else if (j < 32) { f = (D & B) | (~D & C); g = (5 * j + 1) % 16; }
              else if (j < 48) { f = B ^ C ^ D; g = (3 * j + 5) % 16; }
              else { f = C ^ (B | ~D); g = (7 * j) % 16; }
              const tmp = D;
              D = C; C = B;
              const sum = (A + f + K[j] + words[i + g]) | 0;
              B = (B + ((sum << s[j]) | (sum >>> (32 - s[j])))) | 0;
              A = tmp;
            }
            a = (a + A) | 0; b = (b + B) | 0; c = (c + C) | 0; d = (d + D) | 0;
          }
          return [a, b, c, d].map(v => {
            let h = '';
            for (let i = 0; i < 4; i++) h += ((v >>> (i * 8)) & 0xff).toString(16).padStart(2, '0');
            return h;
          }).join('');
        };

        const signKugouQuery = pMap => {
          const sorted = Object.keys(pMap).sort();
          const sig = md5Hex(KG_SALT + sorted.map(k => `${k}=${pMap[k]}`).join('') + KG_SALT);
          return [...sorted.map(k => `${k}=${encodeURIComponent(pMap[k])}`), `signature=${sig}`].join('&');
        };

        const midMatch = cookie.match(/(?:^|;\s*)kg_mid=([^;]+)/i);
        const dfidMatch = cookie.match(/(?:^|;\s*)kg_dfid=([^;]+)/i);
        const uidMatch = cookie.match(/(?:KugooID|userid)=(\d+)/i);
        const tokMatch = cookie.match(/(?:^|[;&\s])t=([^;&\s]+)/i);
        const mid = midMatch ? midMatch[1] : md5Hex('utaha_kg_mid_default');
        const dfid = dfidMatch ? dfidMatch[1] : '-';
        const userid = uidMatch ? uidMatch[1] : '0';
        let token = tokMatch ? tokMatch[1] : '';
        try { token = decodeURIComponent(token); } catch (_) {}

        if (path === '/kugou/search') {
          const kw = param('keywords') || param('key');
          const limit = String(Number(param('limit') || 12));
          let list = [];
          const dbg = {};

          // 1) 主搜：酷狗签名版 complexsearch/v2/search/song（返回 EMixSongID + HQFileHash）
          const sp = {
            appid: '1014',
            bitrate: '0',
            clienttime: String(Date.now()),
            clientver: '1000',
            dfid,
            filter: '10',
            inputtype: '0',
            iscorrection: '1',
            isfuzzy: '0',
            keyword: kw,
            mid,
            page: '1',
            pagesize: limit,
            platform: 'WebFilter',
            privilege_filter: '0',
            srcappid: '2919',
            userid,
            uuid: mid,
          };
          if (token) sp.token = token;
          const r1 = await fetch(`https://complexsearch.kugou.com/v2/search/song?${signKugouQuery(sp)}`, { headers });
          const t1 = await r1.text();
          let d1 = {};
          try { d1 = JSON.parse(t1); } catch (_) {}
          dbg.complex = { status: r1.status, err_code: d1?.error_code ?? d1?.err_code, len: d1?.data?.lists?.length || 0 };
          const rawKgList = d1?.data?.lists || [];
          list = rawKgList
            .map(s => {
              const hq = s.HQFileHash || '';
              const fh = s.FileHash || '';
              const mainHash = hq || fh;
              const albumId = s.AlbumID || '';
              const emix = s.EMixSongID || '';
              const originType = (s.IsOriginal === 1 || s.is_original === 1 || (s.trans_param && s.trans_param.is_original === 1) || /原唱/.test(String(s.TagContent || s.tag_content || ''))) ? 1 : 0;
              const isInst = (s.trans_param && s.trans_param.language === '纯音乐') ? 1 : 0;
              return {
                id: mainHash ? `${mainHash}|${albumId}|${emix}|${fh}` : '',
                name: stripEm(s.SongName || s.FileName || ''),
                artist: s.SingerName ? [stripEm(s.SingerName)] : [],
                cover: s.Image ? toHttps(String(s.Image).replace('{size}', '400')) : '',
                originType,
                isInst,
              };
            })
            .filter(x => x.id);

          // 2) 备选：songsearch/song_search_v2
          if (!list.length) {
            const r2 = await fetch(
              `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(kw)}&page=1&pagesize=${limit}&userid=0&clientver=&platform=WebFilter&filter=2&iscorrection=1&privilege_filter=0`,
              { headers }
            );
            const d2 = await r2.json().catch(() => ({}));
            dbg.v2 = { status: r2.status, err_code: d2?.error_code, len: d2?.data?.lists?.length || 0 };
            list = (d2?.data?.lists || [])
              .map(s => {
                const hq = s.HQFileHash || '';
                const fh = s.FileHash || '';
                const mainHash = hq || fh;
                const albumId = s.AlbumID || '';
                const emix = s.EMixSongID || (s.MixSongID ? `aaid:${s.MixSongID}` : '');
                return {
                  id: mainHash ? `${mainHash}|${albumId}|${emix}|${fh}` : '',
                  name: stripEm(s.SongName || s.FileName || ''),
                  artist: s.SingerName ? [stripEm(s.SingerName)] : [],
                  cover: '',
                };
              })
              .filter(x => x.id);
          }

          // 3) 兜底：mobilecdn v3（附带 album_audio_id）
          if (!list.length) {
            const r3 = await fetch(
              `https://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(kw)}&page=1&pagesize=${limit}&showtype=1`,
              { headers }
            );
            const d3 = await r3.json().catch(() => ({}));
            dbg.mobilecdn = { status: r3.status, err_code: d3?.errcode, len: d3?.data?.info?.length || 0 };
            list = (d3?.data?.info || [])
              .map(s => {
                const hq = s['320hash'] || '';
                const fh = s.hash || '';
                const mainHash = hq || fh;
                const aaid = s.album_audio_id ? `aaid:${s.album_audio_id}` : '';
                return {
                  id: mainHash ? `${mainHash}|${s.album_id || ''}|${aaid}|${fh}` : '',
                  name: stripEm(s.songname || s.filename || ''),
                  artist: s.singername ? [stripEm(s.singername)] : [],
                  cover: '',
                };
              })
              .filter(x => x.id);
          }

          if (param('debug') === '1') {
            return jsonResp({ code: 0, data: list.slice(0, 5), rawFirst3: rawKgList.slice(0, 3), debug: dbg });
          }
          return jsonResp({ code: 0, data: list, ...(list.length ? {} : { debug: dbg }) });
        }

        if (path === '/kugou/url' || path === '/kugou/lyric') {
          const parts = param('id').split('|');
          const primaryHash = parts[0] || '';
          const albumId = parts[1] || '';
          const emixRaw = parts[2] || '';
          const fallbackHash = parts[3] || primaryHash;
          const isAaid = emixRaw.startsWith('aaid:');
          const albumAudioId = isAaid ? emixRaw.slice(5) : '';
          const emix = isAaid ? '' : emixRaw;

          const hashes = primaryHash && fallbackHash && primaryHash !== fallbackHash
            ? [primaryHash, fallbackHash]
            : [primaryHash || fallbackHash];

          let playUrl = '';
          let lyric = '';
          let cover = '';
          let isFreePart = false;
          let chorusStart = 0;
          let lastDebug = null;

          const fetchTimed = (u, opt, ms = 5000) => {
            const ctrl = new AbortController();
            const t = setTimeout(() => ctrl.abort(), ms);
            return fetch(u, { ...opt, signal: ctrl.signal }).finally(() => clearTimeout(t));
          };

          // 1) 主通道：酷狗网页端签名接口 wwwapi.kugou.com/play/songinfo（5秒超时，防挂死）
          for (const h of hashes) {
            if (!h) continue;
            const encId = emix || (albumAudioId && /^\d+$/.test(albumAudioId) ? Number(albumAudioId).toString(36) : '');
            const pMap = {
              appid: '1014',
              clienttime: String(Date.now()),
              clientver: '20000',
              dfid,
              mid,
              platid: '4',
              srcappid: '2919',
              userid,
              uuid: mid,
            };
            if (encId) {
              pMap.encode_album_audio_id = encId;
            } else {
              pMap.hash = h;
              if (albumId) pMap.album_id = albumId;
            }
            pMap.token = token || '';

            try {
              const r = await fetchTimed(`https://wwwapi.kugou.com/play/songinfo?${signKugouQuery(pMap)}`, { headers }, 5000);
              const d = await r.json().catch(() => ({}));
              const info = d?.data || {};
              lastDebug = {
                via: 'songinfo',
                http: r.status,
                status: d?.status,
                err_code: d?.err_code ?? d?.error_code ?? d?.errcode,
                msg: d?.msg || d?.error || d?.errmsg || '',
                hasEmix: Boolean(emix || albumAudioId),
                hasToken: Boolean(token),
              };
              if (!lyric && info.lyrics) lyric = info.lyrics;
              if (!cover && info.img) cover = toHttps(info.img);
              const u0 = info.play_url || info.play_backup_url || '';
              if (u0) {
                playUrl = u0;
                isFreePart = Boolean(Number(info.is_free_part) === 1 && Number(info.timelength) > 0 && Number(info.timelength) <= 65000);
                break;
              }
            } catch (e) {
              lastDebug = { via: 'songinfo', error: String(e?.message || e) };
            }
          }

          // 2) 酷狗 H5 getSongInfo（既可兜底直链，又能提取 climax_info 副歌高潮起止点）
          if (fallbackHash || primaryHash) {
            try {
              const r2 = await fetchTimed(
                `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(fallbackHash || primaryHash)}`,
                { headers: buildHeaders('https://m.kugou.com') },
                3500
              );
              const d2 = await r2.json().catch(() => ({}));
              if (!playUrl) {
                const u2 = d2?.url || d2?.backup_url?.[0] || '';
                if (u2) playUrl = u2;
              }
              if (!cover && d2?.imgUrl) cover = toHttps(String(d2.imgUrl).replace('{size}', '400'));
              const cs = Number(d2?.climax_info?.start_time || 0);
              if (cs > 0) chorusStart = Math.round(cs / 1000);
            } catch (_) {}
          }

          // 3) KRC 双语歌词解码（提取中文译文 tlyric）
          let tlyric = '';
          let yrc = '';
          const krcHash = fallbackHash || primaryHash;
          if (krcHash && (playUrl || path === '/kugou/lyric')) {
            try {
              const KRC_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];
              const b64ToBytes = b64 => {
                const bin = atob(String(b64 || '').replace(/\s+/g, ''));
                const u8 = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
                return u8;
              };
              const fmtKrcTime = ms => {
                const t = Math.max(0, Number(ms) || 0);
                const m = Math.floor(t / 60000);
                const s = Math.floor((t % 60000) / 1000);
                const cs = Math.floor((t % 1000) / 10);
                return `[${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;
              };

              let cand = null;
              for (const kh of [...new Set([fallbackHash, primaryHash].filter(Boolean))]) {
                const rs = await fetchTimed(
                  `https://lyrics.kugou.com/search?ver=1&man=yes&client=mobi&hash=${encodeURIComponent(kh)}`,
                  { headers: buildHeaders('https://www.kugou.com') },
                  3500
                );
                const ds = await rs.json().catch(() => ({}));
                const cands = Array.isArray(ds?.candidates) ? ds.candidates : [];
                if (cands.length) {
                  cand = cands.find(c => c?.id && c?.accesskey && Number(c?.krctype) === 1) || cands.find(c => c?.id && c?.accesskey) || null;
                  if (cand) break;
                }
              }

              if (cand) {
                const rd = await fetchTimed(
                  `https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=krc&charset=utf8`,
                  { headers: buildHeaders('https://www.kugou.com') },
                  3500
                );
                const dd = await rd.json().catch(() => ({}));
                if (dd?.content) {
                  const raw = b64ToBytes(dd.content);
                  if (raw.length > 4) {
                    const body = raw.slice(4);
                    for (let i = 0; i < body.length; i++) body[i] ^= KRC_KEY[i % 16];
                    const dsStream = new DecompressionStream('deflate');
                    const krcText = (await new Response(new Blob([body]).stream().pipeThrough(dsStream)).text()).replace(/^\uFEFF/, '');

                    let transRows = null;
                    const langMatch = krcText.match(/\[language:([^\]]+)\]/);
                    if (langMatch) {
                      try {
                        const langJson = JSON.parse(new TextDecoder('utf-8').decode(b64ToBytes(langMatch[1])));
                        const list = Array.isArray(langJson?.content) ? langJson.content : [];
                        const zh = list.find(x => x && Number(x.type) === 1 && Array.isArray(x.lyricContent));
                        if (zh) transRows = zh.lyricContent;
                      } catch (_) {}
                    }

                    const origLines = [];
                    const transLines = [];
                    const krcWordLines = [];
                    let rowIdx = 0;
                    for (const line of krcText.split(/\r?\n/)) {
                      const m = line.match(/^\[(\d+),(\d+)\](.*)$/);
                      if (!m) continue;
                      const ts = fmtKrcTime(m[1]);
                      const clean = m[3].replace(/<\d+,\d+,\d+>/g, '').trim();
                      origLines.push(`${ts}${clean}`);
                      if (/<\d+,\d+,\d+>/.test(m[3])) krcWordLines.push(line.trim());
                      if (transRows && rowIdx < transRows.length) {
                        const row = transRows[rowIdx];
                        const tr = (Array.isArray(row) ? row.join('') : String(row || '')).trim();
                        if (tr && tr !== '//') transLines.push(`${ts}${tr}`);
                      }
                      rowIdx++;
                    }
                    if (krcWordLines.length) yrc = krcWordLines.join('\n');
                    if (origLines.length && transLines.length) {
                      lyric = origLines.join('\n');
                      tlyric = transLines.join('\n');
                    } else if (!lyric && origLines.length) {
                      lyric = origLines.join('\n');
                    }
                  }
                }
              }
            } catch (_) {}
          }

          return jsonResp({
            code: playUrl ? 0 : -1,
            url: playUrl ? `${url.origin}/stream?ref=kugou&url=${encodeURIComponent(playUrl)}` : '',
            lyric,
            tlyric,
            yrc,
            cover,
            isFreePart,
            chorusStart,
            ...(playUrl ? {} : { debug: lastDebug }),
          });
        }

        if (path === '/kugou/probe') {
          const rawId = param('id');
          const parts = rawId.split('|');
          const hash = (parts[0] || '').trim();
          const albumId = (parts[1] || '').trim();
          const emixRaw = (parts[2] || '').trim();
          const isAaid = emixRaw.startsWith('aaid:');
          const emix = isAaid ? '' : emixRaw;
          const albumAudioId = isAaid ? emixRaw.slice(5) : '';
          const fallbackHash = (parts[3] || '').trim();
          const krcHash = fallbackHash || hash;

          let songInfoKeys = [];
          let songMeta = {};
          let songInfoExtras = {};
          let h5Probe = null;
          try {
            const encId = emix || (albumAudioId && /^\d+$/.test(albumAudioId) ? Number(albumAudioId).toString(36) : '');
            if (encId || hash) {
              const pMap = {
                appid: '1014', clienttime: String(Date.now()), clientver: '20000',
                dfid, mid, platid: '4', srcappid: '2919',
                userid, uuid: mid,
              };
              if (token) pMap.token = token;
              if (encId) pMap.encode_album_audio_id = encId;
              else pMap.hash = hash;
              if (albumId) pMap.album_id = albumId;
              const r = await fetch(`https://wwwapi.kugou.com/play/songinfo?${signKugouQuery(pMap)}`, { headers });
              const d = await r.json().catch(() => ({}));
              const info = d?.data || {};
              songInfoKeys = Object.keys(info);
              songMeta = {
                audio_name: info.audio_name || '',
                album_name: info.album_name || '',
                bitrate: info.bitrate || 0,
                filesize: info.filesize || 0,
                timelength: info.timelength || 0,
                privilege: info.privilege,
                is_free_part: info.is_free_part,
                hasClimax: Boolean(info.climax || info.chorus),
                climax: info.climax || info.chorus || null,
                img: info.img || '',
              };
              songInfoExtras = Object.fromEntries(
                Object.entries(info).filter(([k]) => /chorus|climax|high|try|free|part|begin|end|start|offset|clip|bit|size|qual|vip|priv|hash|timelength/i.test(k))
              );
            }
          } catch (_) {}

          if (krcHash) {
            try {
              const rH5 = await fetch(
                `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${encodeURIComponent(krcHash)}`,
                { headers: buildHeaders('https://m.kugou.com') }
              );
              const dH5 = await rH5.json().catch(() => ({}));
              h5Probe = {
                keys: Object.keys(dH5),
                extra: dH5.extra || null,
                privilege: dH5.privilege,
                status: dH5.status,
                timeLength: dH5.timeLength,
                chorusExtras: Object.fromEntries(
                  Object.entries(dH5).filter(([k]) => /chorus|climax|high|try|free|part|begin|end|start|offset|clip/i.test(k))
                ),
              };
            } catch (_) {}
          }

          let krcInfo = { ok: false };
          if (krcHash) {
            try {
              const sr = await fetch(`https://lyrics.kugou.com/search?ver=1&man=yes&client=mobi&hash=${encodeURIComponent(krcHash)}`, { headers });
              const sd = await sr.json().catch(() => ({}));
              const cand = Array.isArray(sd?.candidates) && sd.candidates[0];
              if (cand && cand.id && cand.accesskey) {
                const dr = await fetch(`https://lyrics.kugou.com/download?ver=1&client=pc&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}&fmt=krc&charset=utf8`, { headers });
                const dd = await dr.json().catch(() => ({}));
                if (dd?.content) {
                  const b64ToBytes = b64 => {
                    const bin = atob(String(b64).replace(/\s+/g, ''));
                    const arr = new Uint8Array(bin.length);
                    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
                    return arr;
                  };
                  const raw = b64ToBytes(dd.content);
                  const KRC_KEY = [64, 71, 97, 119, 94, 50, 116, 71, 81, 54, 49, 45, 206, 210, 110, 105];
                  const body = raw.slice(4);
                  for (let i = 0; i < body.length; i++) body[i] ^= KRC_KEY[i % 16];
                  const krcText = (await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate'))).text()).replace(/^\uFEFF/, '');
                  const langMatch = krcText.match(/\[language:([^\]]+)\]/);
                  const langs = [];
                  if (langMatch) {
                    const langJson = JSON.parse(new TextDecoder('utf-8').decode(b64ToBytes(langMatch[1])));
                    for (const item of (langJson?.content || [])) {
                      const rows = Array.isArray(item?.lyricContent) ? item.lyricContent : [];
                      langs.push({
                        type: item?.type,
                        language: item?.language,
                        rows: rows.length,
                        sample: rows.slice(0, 3).map(r => (Array.isArray(r) ? r.join(' ') : String(r || ''))),
                      });
                    }
                  }
                  const headerTags = krcText.split(/\r?\n/).filter(l => /^\[[a-zA-Z_]+:/.test(l) && !l.startsWith('[language:')).slice(0, 12);
                  const wordLines = krcText.split(/\r?\n/).filter(l => /^\[\d+,\d+\].*<\d+,\d+,\d+>/.test(l));
                  krcInfo = {
                    ok: true,
                    headerTags,
                    wordLineCount: wordLines.length,
                    wordSample: wordLines.slice(0, 3),
                    languages: langs,
                  };
                }
              }
            } catch (e) {
              krcInfo = { ok: false, error: String(e) };
            }
          }
          return jsonResp({ platform: 'kugou', id: rawId, songMeta, songInfoKeys, songInfoExtras, h5Probe, krcInfo });
        }
      }

      return jsonResp({ error: 'Not Found' }, 404);
    } catch (err) {
      return jsonResp({ ok: false, error: String((err && err.message) || err) }, 500);
    }
  },
};