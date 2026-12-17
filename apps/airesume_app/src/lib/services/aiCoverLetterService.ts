import { callGeminiWithAllKeysFallback } from '@/lib/utils/gemini-api-fallback';
import { parseJsonObjectLoose } from '@/lib/utils/json-extract';

export interface ModularCoverLetterGenerationParams {
    cvData: any;
    jobData: any;
    recipientName?: string;
    companyName?: string;
    promptOverride?: string;
    tone?: string;
    length?: string;
    creativity?: number;
    personalization?: number;
    skipExperience?: boolean;
    skipProjects?: boolean;
    mode?: 'manual' | 'assist' | 'full';
}

export const aiCoverLetterService = {
    async generateModularCoverLetter(params: ModularCoverLetterGenerationParams): Promise<{ structuredContent: any; legacyBody: string }> {
        // Validators below close over `params` (target company), so the AI call
        // must stay inside this method.
        const prompt = createCoverLetterPrompt(params);

        console.log('🤖 aiCoverLetterService - Generating modular cover letter with params:', {
            tone: params.tone,
            mode: params.mode,
            creativity: params.creativity
        });
        
        const generatedContent = await callGeminiWithAllKeysFallback(prompt, {
            // The body alone is 200-320 words plus JSON scaffolding. The previous
            // un-optioned call inherited the local model's 2048-token default,
            // which truncated the closing section.
            maxTokens: 4096,
            temperature: 0.5,
            action: 'cover_letter_generation',
            endpoint: '/api/ai/cover-letter',
            validate: (content) => {
                const parsed = parseJsonObjectLoose(content);
                if (!parsed || typeof parsed !== 'object') return 'cover letter was not JSON';
                const sections = (parsed as any).sections;
                if (!sections || typeof sections !== 'object') return 'cover letter has no sections';
                const keys = ['introduction', 'experience_bridge_1', 'experience_bridge_2', 'motivation', 'closing'];
                const filled = keys.filter((key) => typeof sections[key]?.text === 'string' && sections[key].text.trim().length > 20);
                if (filled.length < 3) return 'cover letter has too few written sections';
                const body = keys.map((key) => sections[key]?.text || '').join(' ').trim();
                // The prompt asks for a thorough letter (1000+ chars). A terse
                // answer means the model gave up or was truncated, not that it
                // tailored anything.
                if (body.length < 600) return 'cover letter body is too short to be tailored';
                // A letter that never names the target company did not use the
                // JD; let the next provider try instead of shipping boilerplate.
                const company = String(params.companyName || params.jobData?.company || '').trim();
                if (company && company !== 'Target Company' && !body.toLowerCase().includes(company.toLowerCase())) {
                    return 'cover letter never mentions the target company';
                }
                return true;
            },
        });

        if (!generatedContent) {
            throw new Error('No content generated from AI');
        }

        const structuredContent = extractJsonFromResponse(generatedContent);

        if (!structuredContent) {
            console.error('❌ aiCoverLetterService - Failed to parse JSON:', generatedContent);
            throw new Error('Failed to parse generated content as JSON');
        }

        const legacyBody = formatLegacyBody(structuredContent);

        return {
            structuredContent,
            legacyBody
        };
    }
};

function createCoverLetterPrompt(params: ModularCoverLetterGenerationParams) {
    const {
        cvData,
        jobData,
        recipientName,
        companyName,
        promptOverride,
        tone = 'Professional',
        length = 'Medium',
        creativity = 50,
        personalization = 70,
        skipExperience = false,
        skipProjects = false,
        mode = 'assist'
    } = params;

    if (promptOverride) {
        const targetCompany = companyName || jobData?.company || 'Target Company';
        const targetLocation = jobData?.location || '';

        return `${promptOverride}

### Output JSON Format
You must return only valid JSON matching this schema:
{
  "header": { "recipient": "${recipientName || 'Hiring Manager'}", "company": "${targetCompany}", "location": "${targetLocation}" },
  "sections": {
    "introduction": { "title": "The Hook", "text": "[Generated Intro]" },
    "experience_bridge_1": { "title": "Key Skill 1", "jd_context": "[Requirement from JD]", "text": "[Persuasive Paragraph]" },
    "experience_bridge_2": { "title": "Key Skill 2", "jd_context": "[Requirement from JD]", "text": "[Persuasive Paragraph]" },
    "motivation": { "title": "Why This Role", "text": "[Generated Motivation]" },
    "closing": { "title": "Next Steps", "text": "[Generated Closing]" }
  },
  "metadata": { "primary_keywords": [], "tone": "${tone}" }
}`;
    }

    const cvJson = JSON.stringify(cvData).substring(0, 15000);
    const jdText = JSON.stringify(jobData).substring(0, 5000);
    const targetRole = jobData?.title || jobData?.jobTitle || 'Target Role';
    const targetCompany = companyName || jobData?.company || 'Target Company';
    const candidateName = cvData?.basics?.name || 'Candidate';

    return `Analyze the candidate's CV and the target Job Description to generate a modular cover letter.

### Input Context
- **Candidate Name:** ${candidateName}
- **Target Role:** ${targetRole}
- **Target Company:** ${targetCompany}
- **CV Context:** ${cvJson}
- **JD Context:** ${jdText}

### AI Writing Configuration
- **Tone:** ${tone} (e.g., Confident, Technical, Friendly)
- **Length:** ${length}
- **Creativity Level:** ${creativity}/100 (Higher means more expressive storytelling, lower means precise/formal)
- **Personalization Depth:** ${personalization}/100 (Higher means deeper integration of specific JD requirements)
- **Constraints:** ${skipExperience ? 'Avoid detailed work history. ' : ''}${skipProjects ? 'Avoid detailed project info. ' : ''}
- **Writing Mode:** ${mode}

### Generation Requirements
1. **Introduction:** Hook the recruiter by referencing the company mission and the candidate's specific enthusiasm.
2. **The Match:** Identify the strongest quantified achievements in the CV that solve specific JD requirements.
3. **Motivation:** Address cultural alignment and why the candidate is specifically excited about ${targetCompany}.
4. **Closing:** A bold Call to Action (CTA), ending with a formal sign-off (e.g., "Sincerely,\n\n${candidateName}"). Ensure this signature is included in the closing section text.
5. **Length Constraint:** The overall generated body text (the sum of the sections: introduction, experience_bridge_1, experience_bridge_2, motivation, closing) MUST be at least 1000 characters long, adhering to industry standards for thoroughness, detail, and professionalism. Do not write short placeholders or single-sentence paragraphs.

### Output JSON Format
You must return only valid JSON matching this schema:
{
  "header": {
    "recipient": "${recipientName || 'Hiring Manager'}",
    "company": "${targetCompany}",
    "location": "${jobData?.location || ''}"
  },
  "sections": {
    "introduction": {
      "title": "The Hook",
      "text": "[Generated Intro]"
    },
    "experience_bridge_1": {
      "title": "Key Skill 1",
      "jd_context": "[Requirement from JD]",
      "text": "[Persuasive Paragraph]"
    },
    "experience_bridge_2": {
      "title": "Key Skill 2",
      "jd_context": "[Requirement from JD]",
      "text": "[Persuasive Paragraph]"
    },
    "motivation": {
      "title": "Why This Role",
      "text": "[Generated Motivation]"
    },
    "closing": {
      "title": "Next Steps",
      "text": "[Generated Closing]"
    }
  },
  "metadata": {
    "primary_keywords": ["Keyword1", "Keyword2"],
    "tone": "${tone}",
    "match_quality": 85,
    "metrics": {
      "role_alignment": 85,
      "impact_value": 80,
      "clarity_flow": 90,
      "tone_suitability": 85,
      "ats_friendliness": 80
    }
  }
}`;
}

function extractJsonFromResponse(content: string): any {
    return parseJsonObjectLoose(content);
}

function formatLegacyBody(structuredData: any): string {
    if (!structuredData) return '';
    if (typeof structuredData.body === 'string' && structuredData.body.trim()) {
        return structuredData.body.trim();
    }
    if (typeof structuredData.content === 'string' && structuredData.content.trim()) {
        return structuredData.content.trim();
    }
    if (!structuredData.sections || typeof structuredData.sections !== 'object') return '';
    const sections = structuredData.sections;
    const orderedKeys = ['introduction', 'experience_bridge_1', 'experience_bridge_2', 'motivation', 'closing'];
    const parts: string[] = [];

    for (const key of orderedKeys) {
        const entry = sections[key];
        const text = typeof entry === 'string' ? entry : entry?.text;
        if (typeof text === 'string' && text.trim()) {
            parts.push(text.trim());
        }
    }

    // Fallback: include any other section values if the model renamed keys
    if (parts.length === 0) {
        for (const entry of Object.values(sections)) {
            const text = typeof entry === 'string' ? entry : (entry as any)?.text;
            if (typeof text === 'string' && text.trim()) {
                parts.push(text.trim());
            }
        }
    }

    return parts.join('\n\n');
}
