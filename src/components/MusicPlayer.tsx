import { useEffect, useRef } from 'react';
import APlayer from 'aplayer';
import 'aplayer/dist/APlayer.min.css';
import '../styles/aplayer.css';
import { jsonp } from '../utils/jsonp';
import { setPlaybackTimeProvider, updateNowPlaying } from '../utils/nowPlaying';
import { getAutoplay, hasAutoplayChoice, subscribeAutoplay } from '../utils/autoplay';

/**
 * 音乐播放器（QQ 音乐歌单）
 *
 * 为什么不用 Meting 的 `type=url` 直链？
 * api.i-meto.com 这类公共 Meting 实例的取链分支已经失效（返回 404 / 空）：
 * QQ 音乐的播放地址现在必须由 vkey 接口签名下发，公共实例拿不到。
 *
 * 现在的做法：
 * 1. 仍然用 Meting 的 playlist 接口拿歌单元数据（标题 / 歌手 / 封面都正常）；
 * 2. 逐批调用 QQ 音乐官方 vkey 接口（u.y.qq.com，JSONP 方式，无需登录）取播放地址；
 *    —— 免费曲目可以拿到 purl，会员 / 版权受限曲目 purl 为空。
 * 3. 会员曲目保留在列表里、名称置灰，点击给提示；
 *    播放过程中遇到它们直接跳过（一次跳到下一首可播的，不逐首试）。
 */

const PLAYLIST_API =
  'https://api.i-meto.com/meting/api?server=tencent&type=playlist&id=3148556956';
const VKEY_API = 'https://u.y.qq.com/cgi-bin/musicu.fcg';
const AUDIO_CDN = 'https://aqqmusic.tc.qq.com/';
const VKEY_BATCH = 80;

/** 收起状态：鼠标离开多久后收起封面 */
const HIDE_DELAY = 1200;
/** 刚进站时保持展开的时长 */
const FIRST_HIDE_DELAY = 4500;

type MetingTrack = {
  title?: string;
  name?: string;
  author?: string;
  artist?: string;
  url?: string;
  pic?: string;
  cover?: string;
};

type PlayerAudio = {
  name: string;
  artist: string;
  url: string;
  cover: string;
  lrc: string;
  /** 保留 songmid，便于 vkey 过期时重新取链 */
  mid?: string;
};

/** 从 Meting 的 url 里取出 QQ 音乐的 songmid */
function songmidOf(url?: string): string {
  if (!url) return '';
  const m = url.match(/[?&]id=([^&]+)/);
  return m ? m[1] : '';
}

/** 一批 songmid → { songmid: 可播放地址 } */
async function resolveVkeyBatch(songmids: string[]): Promise<Record<string, string>> {
  const payload = {
    req_0: {
      module: 'vkey.GetVkeyServer',
      method: 'CgiGetVkey',
      param: {
        guid: String(Math.floor(Math.random() * 9e9) + 1e9),
        songmid: songmids,
        songtype: songmids.map(() => 0),
        uin: '0',
        loginflag: 1,
        platform: '20',
      },
    },
    comm: { uin: 0, format: 'json', ct: 24, cv: 0 },
  };

  const res = await jsonp<any>(`${VKEY_API}?data=${encodeURIComponent(JSON.stringify(payload))}`);
  const info: any[] = res?.req_0?.data?.midurlinfo ?? [];
  const map: Record<string, string> = {};

  info.forEach((item, idx) => {
    const mid = item?.songmid || songmids[idx];
    const purl = typeof item?.purl === 'string' ? item.purl.trim() : '';
    if (!mid || !purl) return;
    map[mid] = /^https?:\/\//.test(purl) ? purl.replace(/^http:/, 'https:') : AUDIO_CDN + purl;
  });

  return map;
}

/** 全部 songmid 批量解析（分批顺序请求；某批失败即放弃后续，避免长时间空白） */
async function resolveAllVkeys(songmids: string[]): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (let i = 0; i < songmids.length; i += VKEY_BATCH) {
    const chunk = songmids.slice(i, i + VKEY_BATCH);
    try {
      Object.assign(result, await resolveVkeyBatch(chunk));
    } catch (err) {
      console.warn('[MusicPlayer] vkey 批次失败，停止解析', err);
      break;
    }
  }
  return result;
}

/** 轻量提示，会员曲目点击时给出反馈 */
function toast(message: string) {
  const old = document.getElementById('aplayer-toast');
  if (old) old.remove();

  const el = document.createElement('div');
  el.id = 'aplayer-toast';
  el.textContent = message;
  el.style.cssText = [
    'position:fixed',
    'left:50%',
    'bottom:120px',
    'transform:translateX(-50%)',
    'padding:10px 18px',
    'border-radius:999px',
    'background:rgba(11,24,35,.55)',
    '-webkit-backdrop-filter:blur(18px)',
    'backdrop-filter:blur(18px)',
    'border:1px solid rgba(255,255,255,.28)',
    'color:#fff',
    'font-size:13px',
    'z-index:100000',
    'pointer-events:none',
    'box-shadow:0 12px 36px rgba(2,10,22,.35)',
    'opacity:0',
    'transition:opacity .2s ease',
  ].join(';');
  document.body.appendChild(el);
  requestAnimationFrame(() => {
    el.style.opacity = '1';
  });
  window.setTimeout(() => {
    el.style.opacity = '0';
    window.setTimeout(() => el.remove(), 250);
  }, 2200);
}

export default function MusicPlayer() {
  const containerRef = useRef<HTMLDivElement>(null);
  const aplayerInstance = useRef<any>(null);
  const stopAutoplayRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    let cancelled = false;

    /** 封面收起 / 鼠标移入展开的交互 */
    const setupCollapse = (playerEl: HTMLElement) => {
      let hideTimer = 0;

      // 列表已经展开（不是 mini 态）时不自动收起
      const isExpanded = () => !playerEl.classList.contains('aplayer-narrow');

      const showCover = () => {
        window.clearTimeout(hideTimer);
        playerEl.classList.remove('hide-cover');
      };

      const hideLater = (delay: number) => {
        window.clearTimeout(hideTimer);
        hideTimer = window.setTimeout(() => {
          if (isExpanded()) return;
          playerEl.classList.add('hide-cover');
        }, delay);
      };

      playerEl.addEventListener('mouseenter', showCover);
      playerEl.addEventListener('mouseleave', () => hideLater(HIDE_DELAY));
      playerEl.addEventListener('touchstart', showCover, { passive: true });

      const switcher = playerEl.querySelector('.aplayer-miniswitcher');
      switcher?.addEventListener('click', () => {
        // APlayer 自己完成了 mini / normal 的切换，这里只跟随新状态
        if (isExpanded()) {
          window.clearTimeout(hideTimer);
          playerEl.classList.remove('hide-cover');
        } else {
          hideLater(HIDE_DELAY);
        }
      });

      // 刚进站先展开一会儿，再自动收起
      hideLater(FIRST_HIDE_DELAY);
    };

    /** APlayer 已随包打包（不走 CDN），这里直接创建实例 */
    const mountPlayer = (audios: PlayerAudio[], hasResolvedUrl: boolean) => {
      if (aplayerInstance.current || !containerRef.current || cancelled) return;

      const player = new APlayer({
        container: containerRef.current,
        fixed: true,
        mini: true,
        theme: '#ffffff',
        autoplay: false,
        loop: 'all',
        order: 'list',
        preload: 'metadata',
        volume: 0.6,
        listFolded: true,
        listMaxHeight: '260px',
        lrcType: 0,
        audio: audios,
      });
      aplayerInstance.current = player;
      setPlaybackTimeProvider(() => player.audio?.currentTime ?? 0);

      // 将当前曲目与播放进度同步给歌词等订阅者
      // 注意：APlayer 的 listswitch 事件在更新 list.index 之前触发，所以优先用事件里的下标
      const publishTrack = (indexOverride?: number) => {
        const index = typeof indexOverride === 'number' ? indexOverride : player.list?.index ?? 0;
        const track = audios[index];
        const playable = !!track?.url;
        updateNowPlaying({
          active: playable,
          mid: playable ? track.mid ?? '' : '',
          title: playable ? track.name : '',
          artist: playable ? track.artist : '',
        });
      };
      const publishTime = () => {
        const audio = player.audio as HTMLAudioElement | undefined;
        updateNowPlaying({
          time: audio?.currentTime ?? 0,
          playing: audio ? !audio.paused : false,
        });
      };
      player.on?.('listswitch', (data?: { index?: number }) => {
        publishTrack(data?.index);
        // 事件先于音频换源触发，此时 currentTime 还是上一首的，先归零
        updateNowPlaying({ time: 0, playing: false });
      });
      player.on?.('play', publishTime);
      player.on?.('pause', publishTime);
      player.audio?.addEventListener('timeupdate', publishTime);
      publishTrack();

      // 可播放的曲目下标（会员曲不在其中）
      const playableIndices = audios.reduce<number[]>((acc, audio, index) => {
        if (audio.url) acc.push(index);
        return acc;
      }, []);

      const nextPlayableFrom = (from: number): number => {
        if (!playableIndices.length) return -1;
        const next = playableIndices.find((index) => index > from);
        return next === undefined ? playableIndices[0] : next;
      };

      // 跳过会员曲：改写下标，一次跳到下一首可播的，而不是逐首试错
      const originalSwitch = player.list.switch.bind(player.list);
      player.list.switch = (index?: number) => {
        if (typeof index === 'number' && audios[index] && !audios[index].url) {
          const target = nextPlayableFrom(index);
          if (target !== -1) index = target;
        }
        return originalSwitch(index);
      };

      const playerEl: HTMLElement | null = document.querySelector('.aplayer.aplayer-fixed');
      if (playerEl) {
        // 不可播放的曲目：只把列表里的文字置灰，不改歌名
        const markUnplayable = () => {
          const listEl = playerEl.querySelector('.aplayer-list');
          if (!listEl) return;
          Array.prototype.forEach.call(listEl.querySelectorAll('li'), (li: HTMLElement, i: number) => {
            li.classList.toggle('ap-unplayable', !audios[i]?.url);
          });
        };
        markUnplayable();
        player.on?.('listswitch', markUnplayable);

        // 列表点击拦截：会员曲目不再"点了没动静"
        const listEl = playerEl.querySelector('.aplayer-list');
        listEl?.addEventListener(
          'click',
          (event) => {
            const target = event.target as HTMLElement | null;
            const li = target?.closest('li');
            if (!li || !li.parentElement) return;
            const index = Array.prototype.indexOf.call(li.parentElement.children, li);
            const audio = audios[index];
            if (audio && !audio.url) {
              event.stopPropagation();
              event.preventDefault();
              toast('该曲目为会员 / 版权受限，公共接口无播放地址');
            }
          },
          true,
        );

        // 播放地址失效（vkey 过期 / 客户端异常）：先尝试重新取链，再降级提示
        const retried = new Set<number>();
        player.audio?.addEventListener('error', async () => {
          const index = player.list?.index ?? 0;
          const current = player.list?.audios?.[index];

          if (!current) return;
          if (retried.has(index)) {
            toast('音频加载失败，正在跳到下一首');
            return;
          }

          retried.add(index);
          if (!current.mid) return;

          try {
            const map = await resolveVkeyBatch([current.mid]);
            const fresh = map[current.mid];
            if (!fresh) return;
            current.url = fresh;
            player.audio.src = fresh;
            player.play();
          } catch {
            /* 交给上面的跳过逻辑 */
          }
        });

        setupCollapse(playerEl);
      }

      if (!hasResolvedUrl) {
        console.warn('[MusicPlayer] 未取得任何可播放地址');
        return player;
      }

      // 从第一首可播的开始；是否自动播放由「关于」里的开关决定
      const startIndex = playableIndices.length ? playableIndices[0] : 0;
      originalSwitch(startIndex);
      publishTrack();

      // 自动播放：开关打开时进站即尝试播放；被浏览器拦截时等首次交互再续播。
      let detachGesture: (() => void) | null = null;
      const stopWaitingGesture = () => {
        detachGesture?.();
        detachGesture = null;
      };
      const waitForGesture = () => {
        if (detachGesture || !getAutoplay() || !player.audio?.paused) return;
        const onFirstGesture = () => {
          stopWaitingGesture();
          if (getAutoplay() && player.audio?.paused) player.play();
        };
        document.addEventListener('pointerdown', onFirstGesture, true);
        document.addEventListener('keydown', onFirstGesture, true);
        document.addEventListener('touchstart', onFirstGesture, true);
        detachGesture = () => {
          document.removeEventListener('pointerdown', onFirstGesture, true);
          document.removeEventListener('keydown', onFirstGesture, true);
          document.removeEventListener('touchstart', onFirstGesture, true);
        };
      };
      player.on?.('play', stopWaitingGesture);

      // 首次到访先不播，等访客在弹窗里做出选择；之后按保存的开关值自动播放
      if (hasAutoplayChoice() && getAutoplay()) {
        player.play();
        waitForGesture();
      }

      const unsubscribeAutoplay = subscribeAutoplay(() => {
        const audio = player.audio;
        if (!audio) return;
        stopWaitingGesture();
        // 关掉开关只代表以后不再自动播，正在放的音乐保持不动；
        // 打开开关时如果暂停中，点开关本身就是一次用户手势，直接接着播。
        if (getAutoplay() && audio.paused) {
          player.play();
        }
      });
      stopAutoplayRef.current = () => {
        unsubscribeAutoplay();
        stopWaitingGesture();
      };

      return player;
    };

    const loadPlaylist = async () => {
      let tracks: MetingTrack[] = [];

      try {
        const res = await fetch(PLAYLIST_API);
        const data = await res.json();
        if (Array.isArray(data)) tracks = data as MetingTrack[];
      } catch (err) {
        console.error('[MusicPlayer] 歌单接口异常', err);
      }

      if (cancelled || !containerRef.current) return;

      if (!tracks.length) {
        mountPlayer(
          [
            {
              name: '歌单加载失败 (Network Error)',
              artist: '系统提示',
              url: '',
              cover: `${import.meta.env.BASE_URL}LEEKLONG.svg`,
              lrc: '',
            },
          ],
          false,
        );
        return;
      }

      const songmids = tracks.map((t) => songmidOf(t.url)).filter(Boolean);
      let vkeys: Record<string, string> = {};

      if (songmids.length) {
        // 先用官方 vkey 接口把播放地址批量换出来（约 1s）
        try {
          vkeys = await resolveAllVkeys(songmids);
        } catch (err) {
          console.warn('[MusicPlayer] vkey 解析失败', err);
        }
      }

      if (cancelled || !containerRef.current) return;

      const audios: PlayerAudio[] = tracks.map((track, idx) => {
        const mid = songmidOf(track.url) || songmids[idx] || '';
        const playable = vkeys[mid] || '';
        return {
          name: track.title || track.name || '未知曲目',
          artist: track.author || track.artist || '未知歌手',
          url: playable,
          cover: track.pic || track.cover || `${import.meta.env.BASE_URL}LEEKLONG.svg`,
          lrc: '',
          mid,
        };
      });

      const playableCount = audios.filter((a) => a.url).length;
      console.info(`[MusicPlayer] 歌单 ${audios.length} 首，可播放 ${playableCount} 首`);

      mountPlayer(audios, playableCount > 0);
    };

    loadPlaylist();

    return () => {
      cancelled = true;
      stopAutoplayRef.current?.();
      stopAutoplayRef.current = null;
      setPlaybackTimeProvider(null);
      if (aplayerInstance.current) {
        aplayerInstance.current.destroy();
        aplayerInstance.current = null;
      }
      updateNowPlaying({ active: false, mid: '', title: '', artist: '', time: 0, playing: false });
    };
  }, []);

  return <div ref={containerRef}></div>;
}
