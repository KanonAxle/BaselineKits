'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  adminGetQuizGuidance, getAdminToken, getQuestion, getStartQuestion, submitQuiz,
  type AiQuizTurn,
} from '../../../lib/api';
import type { Answer, QuestionWithAnswers } from '../../../lib/types';

type Step = { question: QuestionWithAnswers; answerId: string };
const button = 'rounded border border-stone-700 px-4 py-3 text-left text-sm hover:border-orange-500 disabled:opacity-40';

export default function AiQuizPreview() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [consent, setConsent] = useState(false);
  const [question, setQuestion] = useState<QuestionWithAnswers | null>(null);
  const [history, setHistory] = useState<Step[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [conversation, setConversation] = useState<AiQuizTurn[]>([]);
  const [message, setMessage] = useState('');
  const [suggestedId, setSuggestedId] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getAdminToken()) { router.replace('/admin'); return; }
    setAuthorized(true);
    getStartQuestion().then(setQuestion)
      .catch(err => setError(err instanceof Error ? err.message : 'Unable to load the quiz.'));
  }, [router]);

  async function askGuide(event: React.FormEvent) {
    event.preventDefault();
    if (!question || !consent || !message.trim() || busy || conversation.length >= 8) return;
    const next: AiQuizTurn[] = [...conversation, { role: 'user', content: message.trim() }];
    setBusy(true); setError(''); setSuggestedId(null);
    try {
      const guidance = await adminGetQuizGuidance(question.id, next);
      setConversation([...next, { role: 'assistant', content: guidance.reply }]);
      setSuggestedId(guidance.answer_id);
      setMessage('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI guidance failed.');
    } finally { setBusy(false); }
  }

  async function choose(answer: Answer) {
    if (!question || busy) return;
    const nextAnswers = { ...answers, [question.id]: answer.id };
    setBusy(true); setError('');
    try {
      if (answer.result_contact) {
        setResult('This answer would send the customer to the contact page.');
      } else if (answer.next_question_id) {
        const next = await getQuestion(answer.next_question_id);
        setHistory([...history, { question, answerId: answer.id }]);
        setAnswers(nextAnswers);
        setQuestion(next);
        setConversation([]); setMessage(''); setSuggestedId(null);
      } else if (answer.result_kit_id) {
        const response: unknown = await submitQuiz(nextAnswers);
        if (!response || typeof response !== 'object' || !('recommended_kit' in response) ||
            !response.recommended_kit || typeof response.recommended_kit !== 'object' ||
            !('name' in response.recommended_kit) || typeof response.recommended_kit.name !== 'string') {
          throw new Error('The quiz did not return a valid recommendation.');
        }
        setResult(`Recommended kit: ${response.recommended_kit.name}`);
      } else {
        throw new Error('This answer has no next question or result configured.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to continue the quiz.');
    } finally { setBusy(false); }
  }

  function back() {
    const previous = history[history.length - 1];
    if (!previous) return;
    setHistory(history.slice(0, -1));
    setQuestion(previous.question);
    setAnswers(current => { const next = { ...current }; delete next[previous.question.id]; return next; });
    setConversation([]); setMessage(''); setSuggestedId(null); setResult(null); setError('');
  }

  if (!authorized) return <main className="min-h-screen bg-stone-950 p-8 text-stone-400">Checking admin access…</main>;
  const suggested = question?.answers.find(answer => answer.id === suggestedId);
  return <main className="min-h-screen bg-stone-950 text-white">
    <nav className="flex justify-between border-b border-stone-800 px-6 py-4">
      <Link href="/admin" className="text-sm font-bold uppercase">BaselineKits / AI Quiz Preview</Link>
      <Link href="/admin" className="text-sm text-stone-400">← Dashboard</Link>
    </nav>
    <div className="mx-auto max-w-2xl space-y-6 px-6 py-12">
      <h1 className="text-3xl font-bold uppercase">AI Quiz Preview</h1>
      <p className="text-sm text-stone-400">Admin-only preview. Use fictional test answers only; do not enter personal, health, contact, or other sensitive information. The current question, its answer choices, and your messages are sent to OpenAI. AI suggestions may be wrong; you choose the final answer.</p>
      <label className="flex items-start gap-3 text-sm text-stone-300">
        <input type="checkbox" checked={consent} onChange={event => setConsent(event.target.checked)} className="mt-1" />
        I understand this sends the preview conversation to OpenAI and will use fictional answers only.
      </label>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      {result ? <div className="space-y-4 rounded border border-orange-500/40 bg-stone-900 p-6">
        <h2 className="text-xl font-bold">Preview complete</h2><p>{result}</p>
        <button className={button} onClick={() => { setResult(null); setQuestion(null); setHistory([]); setAnswers({}); setConversation([]); setMessage(''); setSuggestedId(null); setError(''); getStartQuestion().then(setQuestion).catch(err => setError(err instanceof Error ? err.message : 'Unable to restart.')); }}>Start over</button>
      </div> : question ? <div className="space-y-5 rounded border border-stone-800 bg-stone-900 p-6">
        <p className="text-xs uppercase tracking-widest text-orange-400">Question {history.length + 1}</p>
        <h2 className="text-xl font-bold">{question.text}</h2>
        <div className="space-y-2" aria-live="polite">
          {conversation.map((turn, index) => <p key={index} className={`rounded p-3 text-sm ${turn.role === 'user' ? 'bg-stone-800 text-white' : 'bg-stone-950 text-stone-300'}`}>
            <strong>{turn.role === 'user' ? 'You' : 'AI guide'}:</strong> {turn.content}
          </p>)}
        </div>
        {suggested && <div className="rounded border border-orange-500/50 p-4">
          <p className="mb-3 text-sm">Suggested: <strong>{suggested.text}</strong></p>
          <button className={button} disabled={busy} onClick={() => void choose(suggested)}>Confirm this answer →</button>
        </div>}
        {conversation.length < 8 ? <form onSubmit={askGuide} className="space-y-2">
          <label htmlFor="ai-preview-message" className="block text-sm">Ask the AI guide or describe your fictional answer</label>
          <textarea id="ai-preview-message" maxLength={1000} required value={message} onChange={event => setMessage(event.target.value)} className="w-full rounded border border-stone-700 bg-stone-950 px-3 py-2 text-white" />
          <button className={button} disabled={!consent || busy || !message.trim()}>{busy ? 'Working…' : 'Ask AI guide'}</button>
        </form> : <p className="text-sm text-stone-400">Conversation limit reached for this question. Choose an answer below.</p>}
        <div className="space-y-2">
          <p className="text-sm text-stone-400">Or select an answer yourself:</p>
          {question.answers.map(answer => <button key={answer.id} className={`${button} block w-full`} disabled={busy} onClick={() => void choose(answer)}>{answer.text}</button>)}
        </div>
        {history.length > 0 && <button className={button} disabled={busy} onClick={back}>← Previous question</button>}
      </div> : !error && <p className="text-stone-400">Loading quiz…</p>}
    </div>
  </main>;
}
