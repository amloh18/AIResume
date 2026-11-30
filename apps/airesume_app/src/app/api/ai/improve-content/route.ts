import { NextRequest, NextResponse } from 'next/server';
import { callGeminiWithAllKeysFallback } from '@/lib/utils/gemini-api-fallback';

/**
 * Improve a CV section / cover-letter body from a user instruction.
 *
 * The caller (Mori cover-letter chat, inline editors) already writes a complete
 * instruction containing the current text, selection and request. This route
 * adds the CV/job context and enforces a non-empty answer.
 *
 * It used to answer a provider failure with a canned "Experienced professional…"
 * paragraph and `success: true`. That silently replaced the user's text with
 * content that ignored their instruction — the exact "the chat ignored me"
 * failure. A failure is now reported as a failure.
 */
export async function POST(request: NextRequest) {
  let promptText = '';
  try {
    const { prompt, cvData, jobData } = await request.json();
    promptText = String(prompt || '').trim();

    if (!promptText) {
      return NextResponse.json(
        { success: false, error: 'Prompt is required' },
        { status: 400 }
      );
    }

    // Truncate context: the instruction is the important part, and an
    // unbounded CV dump pushes a local model past its context window.
    const cvContext = JSON.stringify(cvData || {}, null, 2).slice(0, 12_000);
    const jobContext = jobData ? JSON.stringify(jobData, null, 2).slice(0, 5_000) : '';

    const enhancedPrompt = `
You are an expert CV/resume writer and career coach. Your task is to improve CV content based on the following request:

${promptText}

Additional Context:
- CV Data: ${cvContext}
- Job Context: ${jobContext || 'No specific job context'}

Guidelines for improvement:
1. Follow the user's request exactly. Do not substitute a generic rewrite.
2. Use strong action verbs (developed, implemented, led, managed, created, designed, optimized, increased, reduced)
3. Quantify achievements with specific numbers, percentages, and metrics that already exist in the source
4. Focus on results and impact rather than just responsibilities
5. Use professional, concise language
6. Ensure ATS-friendly formatting and keywords
7. Tailor content to the job context when available
8. Never invent employers, dates, titles, metrics or tools
9. If the text is a cover letter body, make sure it is comprehensive (approx. 200-300 words), covering introduction, alignment of key qualifications, company motivation, and a professional closing statement. Do not use placeholders.

Return ONLY the improved content, without explanations, markdown fences or JSON.
`;

    const content = await callGeminiWithAllKeysFallback(enhancedPrompt, {
      maxTokens: 4000,
      temperature: 0.5,
      action: 'improve_content',
      endpoint: '/api/ai/improve-content',
      // A reply that merely restates the prompt, or an empty one, is not an
      // improvement — let the router continue to the next provider.
      validate: (reply) => {
        const text = reply.trim();
        if (text.length < 20) return 'improvement was empty';
        if (/^```/.test(text)) return 'improvement was wrapped in a code fence';
        return true;
      },
    });

    if (!content || !content.trim()) {
      return NextResponse.json(
        { success: false, error: 'No content generated' },
        { status: 502 }
      );
    }

    return NextResponse.json({
      success: true,
      content: content.trim(),
      timestamp: new Date().toISOString()
    });
  } catch (error: any) {
    console.error('AI content improvement error:', error);
    return NextResponse.json(
      {
        success: false,
        error: error?.message || 'The AI service could not improve this text. Please try again.',
        promptReceived: promptText.slice(0, 200),
      },
      { status: 503 }
    );
  }
}
