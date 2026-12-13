"""Optional local BGE-M3 for report originals, with a cold-index BM25 fallback."""
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
import hashlib
from importlib.util import find_spec
import json
import os
from pathlib import Path
import re
import sys
from threading import Lock

from .retrieval import retrieve_evidence


def prefers_exact(question):
    return bool(re.search(r'\d|多少|几[个家项]|增速|占比|百分比|口径|待填', question))


def fuse(question, keywords, dense, limit):
    """Protect exact-number queries. Use dense ranking on broader questions."""
    if not dense:
        return keywords[:limit]
    by_id = {row['passage_id']: row for row in dense + keywords}
    if prefers_exact(question):
        known_ids = {item['passage_id'] for item in keywords}
        combined = keywords + [row for row in dense if row['passage_id'] not in known_ids]
        return combined[:limit]
    scores = {}
    for weight, ranking in ((2, keywords), (1, dense)):
        for rank, item in enumerate(ranking, 1):
            key = item['passage_id']
            scores[key] = scores.get(key, 0) + weight / (60 + rank)
    return [by_id[key] for key in sorted(scores, key=scores.get, reverse=True)[:limit]]


class SemanticIndex:
    def __init__(self, model_dir, dependency_dir=None):
        self.model_dir = model_dir
        if dependency_dir and dependency_dir.is_dir() and str(dependency_dir) not in sys.path:
            sys.path.append(str(dependency_dir))
        self.available = all((model_dir / name).is_file() for name in ('model.onnx', 'tokenizer.json')) and all(
            find_spec(name) is not None for name in ('numpy', 'onnxruntime', 'tokenizers'))
        self.pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='yanxu-bge') if self.available else None
        self.cache = OrderedDict()
        self.lock = Lock()
        self.session = None

    @classmethod
    def local(cls, data_dir):
        model_dir = Path(os.environ.get('INDUSTRY_BGE_MODEL_DIR') or data_dir / 'eval-bge-m3')
        return cls(model_dir, data_dir / 'eval-bge-deps')

    def _vectors(self, texts):
        import numpy as np
        import onnxruntime as ort
        from tokenizers import Tokenizer

        if self.session is None:
            tokenizer = Tokenizer.from_file(str(self.model_dir / 'tokenizer.json'))
            tokenizer.enable_truncation(max_length=512)
            tokenizer.enable_padding(pad_id=1, pad_token='<pad>')
            options = ort.SessionOptions()
            options.intra_op_num_threads = min(6, os.cpu_count() or 1)
            self.session = ort.InferenceSession(str(self.model_dir / 'model.onnx'), options, providers=['CPUExecutionProvider'])
            self.tokenizer = tokenizer
            self.inputs = {item.name for item in self.session.get_inputs()}
            self.output = self.session.get_outputs()[0].name
        results = []
        order = sorted(range(len(texts)), key=lambda i: len(texts[i]))
        for offset in range(0, len(order), 4):
            batch = self.tokenizer.encode_batch([texts[i] for i in order[offset:offset + 4]])
            ids = np.asarray([row.ids for row in batch], dtype=np.int64)
            mask = np.asarray([row.attention_mask for row in batch], dtype=np.int64)
            feed = {'input_ids': ids, 'attention_mask': mask, 'token_type_ids': np.zeros_like(ids)}
            output = self.session.run([self.output], {k: v for k, v in feed.items() if k in self.inputs})[0]
            dense = output[:, 0, :] if output.ndim == 3 else output
            results.append(dense / np.maximum(np.linalg.norm(dense, axis=1, keepdims=True), 1e-12))
        return np.concatenate(results)[np.argsort(order)]

    def search(self, question, originals, limit):
        keywords = retrieve_evidence(question, originals, top_k=max(12, limit))
        if not self.pool or not originals or (prefers_exact(question) and len(keywords) >= limit):
            return keywords[:limit], False
        # Leave large archives to lexical search. Cold indexes never block a reply.
        if len(originals) > 400:
            return keywords[:limit], False
        texts = [row['title'] + '\n' + row['content'] for row in originals]
        key = hashlib.sha256(json.dumps(texts, ensure_ascii=False).encode()).digest()
        with self.lock:
            future = self.cache.get(key)
            if future is None:
                if len(self.cache) >= 4:
                    old = next((old for old, entry in self.cache.items() if entry.done()), None)
                    if old is None:
                        return keywords[:limit], False
                    del self.cache[old]
                self.cache[key] = self.pool.submit(self._vectors, texts)
                return keywords[:limit], False
            self.cache.move_to_end(key)
            if not future.done() or future.exception():
                return keywords[:limit], False
        query = None
        try:
            index = future.result()
            # ONNX inference does not change the frozen passages. Bound queue wait.
            query = self.pool.submit(self._vectors, [question])
            vector = query.result(timeout=3)[0]
            ranking = index @ vector
            dense = [originals[i] for i in (-ranking).argsort(kind='stable')[:12]]
            return fuse(question, keywords, dense, limit), True
        except Exception:
            if query is not None:
                query.cancel()
            return keywords[:limit], False

    def close(self):
        if self.pool:
            self.pool.shutdown(wait=False, cancel_futures=True)
