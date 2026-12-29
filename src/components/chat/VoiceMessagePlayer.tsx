import React, { useEffect, useRef, useState } from 'react';
import { Download, Mic, Pause, Play } from 'lucide-react';
import { cn } from '../../lib/utils';

interface VoiceMessagePlayerProps {
  src: string;
  name: string;
  durationSec?: number;
  isMine?: boolean;
}

const WAVE_BARS = [35, 60, 45, 85, 70, 50, 95, 65, 40, 80, 90, 55, 75, 45, 88, 60, 40, 72, 55, 38];

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export default function VoiceMessagePlayer({
  src,
  name,
  durationSec,
  isMine,
}: VoiceMessagePlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState<number>(durationSec || 0);
  const [speed, setSpeed] = useState<1 | 1.5 | 2>(1);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    el.playbackRate = speed;
  }, [speed]);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;

    const onTimeUpdate = () => setCurrentTime(el.currentTime || 0);
    const onLoaded = () => {
      if (Number.isFinite(el.duration) && el.duration > 0) {
        setDuration(el.duration);
      }
    };
    const onEnded = () => {
      setIsPlaying(false);
      setCurrentTime(0);
    };

    el.addEventListener('timeupdate', onTimeUpdate);
    el.addEventListener('loadedmetadata', onLoaded);
    el.addEventListener('ended', onEnded);
    return () => {
      el.removeEventListener('timeupdate', onTimeUpdate);
      el.removeEventListener('loadedmetadata', onLoaded);
      el.removeEventListener('ended', onEnded);
    };
  }, []);

  const togglePlay = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const el = audioRef.current;
    if (!el) return;
    try {
      if (isPlaying) {
        el.pause();
        setIsPlaying(false);
      } else {
        await el.play();
        setIsPlaying(true);
      }
    } catch {
      setIsPlaying(false);
    }
  };

  const handleSeek = (idx: number, e: React.MouseEvent) => {
    e.stopPropagation();
    const el = audioRef.current;
    if (!el || !duration) return;
    const target = ((idx + 0.5) / WAVE_BARS.length) * duration;
    el.currentTime = target;
    setCurrentTime(target);
  };

  const cycleSpeed = (e: React.MouseEvent) => {
    e.stopPropagation();
    setSpeed((prev) => (prev === 1 ? 1.5 : prev === 1.5 ? 2 : 1));
  };

  const progressRatio = duration > 0 ? Math.min(1, currentTime / duration) : 0;
  const filledBars = Math.round(progressRatio * WAVE_BARS.length);

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'inline-flex items-center gap-2.5 px-3 py-2 rounded-2xl border min-w-[240px] max-w-xs shadow-2xs',
        isMine
          ? 'bg-sky-50/80 border-sky-200/90'
          : 'bg-slate-50 border-slate-200/90'
      )}
    >
      <audio ref={audioRef} src={src} preload="metadata" />

      <button
        type="button"
        onClick={togglePlay}
        className="w-9 h-9 rounded-full bg-[#2098D0] hover:bg-[#1982b4] text-white flex items-center justify-center shrink-0 shadow-xs transition-transform active:scale-90 cursor-pointer"
        aria-label={isPlaying ? 'Pause voice note' : 'Play voice note'}
      >
        {isPlaying ? (
          <Pause className="w-4 h-4 fill-current" />
        ) : (
          <Play className="w-4 h-4 fill-current ml-0.5" />
        )}
      </button>

      <div className="flex-1 min-w-0">
        <div className="flex items-end gap-[2.5px] h-7 cursor-pointer">
          {WAVE_BARS.map((heightPct, idx) => {
            const active = idx < filledBars;
            return (
              <button
                key={idx}
                type="button"
                onClick={(e) => handleSeek(idx, e)}
                style={{ height: `${heightPct}%` }}
                className={cn(
                  'flex-1 rounded-full transition-colors cursor-pointer min-w-[3px]',
                  active
                    ? 'bg-[#2098D0]'
                    : isPlaying
                      ? 'bg-sky-200 hover:bg-sky-300'
                      : 'bg-slate-300 hover:bg-slate-400'
                )}
                aria-label={`Seek to ${Math.round(((idx + 1) / WAVE_BARS.length) * 100)}%`}
              />
            );
          })}
        </div>
        <div className="flex items-center justify-between mt-1 text-[10px] font-bold text-slate-500">
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Mic className="w-2.5 h-2.5 text-[#2098D0]" />
            {isPlaying ? formatDuration(currentTime) : formatDuration(duration)}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={cycleSpeed}
              className="px-1.5 py-0.2 rounded bg-white border border-slate-200 text-[9px] font-extrabold text-slate-700 hover:border-[#2098D0] cursor-pointer"
              title="Playback speed"
            >
              {speed}x
            </button>
            <a
              href={src}
              download={name}
              className="text-slate-400 hover:text-[#2098D0]"
              title="Download voice note"
            >
              <Download className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
