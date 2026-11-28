# 爆款雷达 · 本机逐字稿。音频不离开本机；模型用本机已有的 faster-whisper small/base。
import sys, json, os, argparse, re
os.environ['HF_HUB_OFFLINE'] = '1'
os.environ['HF_HUB_DISABLE_TELEMETRY'] = '1'
p = argparse.ArgumentParser()
p.add_argument('source', nargs='?')
p.add_argument('--self-test', action='store_true')
a = p.parse_args()
from faster_whisper import WhisperModel
model = None
for name in [os.environ.get('RADAR_ASR_MODEL', 'small'), 'base']:
    try:
        model = WhisperModel(name, device='cpu', compute_type='int8', cpu_threads=4, local_files_only=True)
        break
    except Exception:
        pass
if model is None:
    print(json.dumps({'error': '本机没有可用的识别模型（faster-whisper small 或 base）。'}, ensure_ascii=False), flush=True)
    sys.exit(2)
if a.self_test:
    print(json.dumps({'ok': True, 'model': name}), flush=True)
    sys.exit(0)
# condition_on_previous_text=False：不让上一句带着下一句重复（片尾音乐里常见的「同一句说十遍」）。
segments, info = model.transcribe(a.source, language='zh', vad_filter=True, beam_size=3, condition_on_previous_text=False, no_repeat_ngram_size=4, initial_prompt='以下是普通话口播的简体中文逐字稿，有标点。')
lines = []
for s in segments:
    t = s.text.strip().replace('﹐', '，')
    t = re.sub(r'(.{4,30}?[，。！？])(?:\1){2,}', r'\1', t)
    if t and (not lines or lines[-1]['text'] != t):
        lines.append({'start': round(s.start, 2), 'end': round(s.end, 2), 'text': t})
    print(json.dumps({'type': 'progress', 'percent': min(99, round(s.end / max(info.duration, 0.1) * 100))}), flush=True)
print(json.dumps({'type': 'done', 'duration': round(info.duration, 2), 'lines': lines}, ensure_ascii=False), flush=True)
