export const initialData = {
    sectionTitles: {
        summary: "Professional Summary",
        experience: "Professional Experience",
        education: "Education",
        projects: "Projects",
        certifications: "Certifications",
        awards: "Awards",
        publications: "Publications",
        volunteer: "Volunteer Experience",
        references: "References",
        skills: "Skills",
        languages: "Languages",
        interests: "Interests",
        contact: "Contact"
    },
    basics: {
        name: "Alex Morgan",
        title: "Senior Product Manager",
        email: "alex.morgan@example.com",
        phone: "+1 (555) 123-4567",
        location: "San Francisco, CA",
        github: "github.com/alexmorgan",
        linkedin: "linkedin.com/in/alexmorgan",
        summary: "Results-driven Data Scientist with a Master's degree in Data Science and 5+ years of experience translating complex datasets into significant business impact. Proven expertise in scoping and deploying end-to-end machine learning models, leveraging advanced techniques in Python, R, and SQL to drive multi-million dollar revenue growth and operational efficiency.",
        avatar: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?ixlib=rb-1.2.1&ixid=eyJhcHBfaWQiOjEyMDd9&auto=format&fit=facearea&facepad=2&w=256&h=256&q=80",
        showAvatar: true
    },
    experience: [
        {
            id: "exp1",
            company: "TechNova Solutions",
            role: "Senior Data Analyst",
            date: "Jan 2021 - Present",
            description: "<ul><li>Architected and implemented a modular and scalable data pipeline using Apache Kafka, enhancing data presentation capabilities by 40%.</li><li>Optimized user interaction workflows for data dashboards by identifying and rectifying performance bottlenecks.</li><li>Spearheaded key predictive modeling initiatives yielding a 25% increase in operational efficiency across 3 global teams.</li></ul>"
        },
        {
            id: "exp2",
            company: "Innovate AI",
            role: "Customer Insights Analyst",
            date: "Mar 2017 - Dec 2020",
            description: "<ul><li>Optimized marketing spend and product strategy through data-driven insights, impacting 20% of the customer base.</li><li>Led the development and execution of comprehensive customer segmentation strategies using PowerBI and Tableau.</li></ul>"
        },
        {
            id: "exp3",
            company: "DataTech Analytics",
            role: "Junior Analyst",
            date: "Jun 2015 - Feb 2017",
            description: "<ul><li>Created automated reporting structures, decreasing manual entry times by 40 hours per month.</li><li>Collaborated with data engineering teams to migrate legacy databases to AWS infrastructure securely.</li></ul>"
        }
    ],
    education: [
        {
            id: "edu1",
            institution: "University of California, Berkeley",
            degree: "M.S. Data Science",
            date: "2013 - 2015",
            description: "Graduated with Honors. Focus on Systems Architecture and Machine Learning Algorithms."
        },
        {
            id: "edu2",
            institution: "Stanford University",
            degree: "B.S. Computer Science",
            date: "2009 - 2013",
            description: "Minor in Statistical Analysis. Dean's List all semesters. Led the University Data Science Club."
        }
    ],
    projects: [
        {
            id: "prj1",
            name: "Sales Forecasting Model",
            role: "Lead Analyst",
            date: "2022 - Present",
            description: "<ul><li>Developed a predictive model using XGBoost to forecast quarterly sales, reducing error margin by 15%.</li><li>Integrated the model into the company's primary CRM dashboard via a secure Python REST API.</li></ul>"
        },
        {
            id: "prj2",
            name: "Customer Churn Analyzer",
            role: "Data Scientist",
            date: "2021",
            description: "<ul><li>Built an end-to-end pipeline analyzing user behavior to predict churn with 89% accuracy.</li></ul>"
        }
    ],
    certifications: [
        { id: "cert1", name: "AWS Certified Solutions Architect", issuer: "Amazon Web Services", date: "2023", startDate: "2023", endDate: "Present" },
        { id: "cert2", name: "Google Professional Data Engineer", issuer: "Google Cloud", date: "2021", startDate: "2021", endDate: "2024" },
        { id: "cert3", name: "Certified Kubernetes Administrator", issuer: "CNCF", date: "2020", startDate: "2020", endDate: "2023" }
    ],
    awards: [
        { id: "awd1", name: "Excellence in Analytics Award", title: "Excellence in Analytics Award", issuer: "Innovate AI", date: "2019", startDate: "2019", endDate: "" },
        { id: "awd2", name: "Top Contributor Award", title: "Top Contributor Award", issuer: "Open Source Data Org", date: "2018", startDate: "2018", endDate: "" }
    ],
    skills: [
        {
            id: "sk1",
            category: "Core Languages",
            skillsText: "Python, R, SQL, JavaScript, TypeScript, HTML/CSS",
            skills: ["Python", "R", "SQL", "JavaScript", "TypeScript", "HTML/CSS"],
            levels: [5, 4, 5, 4, 5, 4]
        },
        {
            id: "sk2",
            category: "Frameworks & ML",
            skillsText: "TensorFlow, PyTorch, React, Node.js, Next.js, FastAPI",
            skills: ["TensorFlow", "PyTorch", "React", "Node.js", "Next.js", "FastAPI"],
            levels: [4, 4, 5, 4, 5, 4]
        },
        {
            id: "sk3",
            category: "Data & Cloud Infrastructure",
            skillsText: "AWS, GCP, Docker, Kubernetes, Apache Kafka, PostgreSQL, Redis",
            skills: ["AWS", "GCP", "Docker", "Kubernetes", "Apache Kafka", "PostgreSQL", "Redis"],
            levels: [4, 4, 4, 4, 4, 5, 4]
        }
    ],
    languages: [
        { id: "lang1", language: "English", fluency: "Native", level: 5 },
        { id: "lang2", language: "Hindi", fluency: "Fluent", level: 4 },
        { id: "lang3", language: "Spanish", fluency: "Basic", level: 2 }
    ],
    interests: [
        { id: "int1", name: "Open-source Contributing" },
        { id: "int2", name: "Photography & Visual Arts" },
        { id: "int3", name: "Chess & Strategy" },
        { id: "int4", name: "Bouldering" },
        { id: "int5", name: "Machine Learning Research" }
    ],
    publications: [
        { id: "pub1", title: "Predictive Analytics in Modern E-commerce", name: "Predictive Analytics in Modern E-commerce", publisher: "Journal of Data Science", date: "Oct 2022", startDate: "Oct 2022", endDate: "", description: "Co-authored a comprehensive paper detailing modern algorithmic approaches to cart abandonment." },
        { id: "pub2", title: "Scaling Node.js Microservices", name: "Scaling Node.js Microservices", publisher: "Tech Architecture Weekly", date: "Jan 2020", startDate: "Jan 2020", endDate: "", description: "Published a guide on effectively utilizing Docker and Kubernetes for high-availability systems." }
    ],
    volunteer: [
        { id: "vol1", organization: "Data for Good", role: "Lead Mentor", position: "Lead Mentor", date: "2019 - Present", startDate: "2019", endDate: "Present", description: "<ul><li>Mentoring underprivileged students in fundamental programming and data visualization skills.</li></ul>" },
        { id: "vol2", organization: "Global Tech Rescue", role: "IT Consultant", position: "IT Consultant", date: "2017 - 2019", startDate: "2017", endDate: "2019", description: "<ul><li>Provided pro-bono database management solutions for international disaster relief NGOs.</li></ul>" }
    ],
    references: [
        { id: "ref1", name: "Dr. Jonathan Crane", role: "CTO at TechNova Solutions", position: "CTO", contact: "j.crane@technova.com | +1 555-0192" },
        { id: "ref2", name: "Sarah Jenkins", role: "VP of Engineering at Innovate AI", position: "VP of Engineering", contact: "s.jenkins@innovateai.io | +1 555-9012" }
    ]
};

const MOCK_CANVAS_PREVIEW = {
    ...initialData,
    skills: [
        { category: 'Core Languages', skillsText: 'Python, R, SQL, JavaScript, HTML/CSS', skills: ['Python', 'R', 'SQL', 'JavaScript', 'HTML/CSS'], levels: [5, 4, 5, 4, 4] },
        { category: 'Frameworks', skillsText: 'TensorFlow, PyTorch, React, Node.js', skills: ['TensorFlow', 'PyTorch', 'React', 'Node.js'], levels: [4, 4, 5, 4] },
        { category: 'Tools & Tech', skillsText: 'Tableau, PowerBI, Docker, Git, AWS', skills: ['Tableau', 'PowerBI', 'Docker', 'Git', 'AWS'], levels: [4, 4, 3, 5, 4] },
    ],
    languages: [
        { language: 'English', fluency: 'Native', level: 5 },
        { language: 'Hindi', fluency: 'Fluent', level: 4 },
        { language: 'Spanish', fluency: 'Basic', level: 2 },
    ],
    interests: [
        { name: 'Open-source contributing' },
        { name: 'Photography' },
        { name: 'Chess' },
        { name: 'Bouldering' },
    ],
    stats: { years: '8+', projects: '20+', industries: '3' },
};

const hasPreviewContent = (value: any): boolean => {
    if (value == null) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'string') return value.trim().length > 0;
    if (typeof value === 'object') return Object.values(value).some(hasPreviewContent);
    return true;
};

/**
 * A bounded sample of the candidate's data, for section-STYLE previews.
 *
 * The style picker used to feed each thumbnail the entire real CV: a section with 40
 * skills or a long summary painted a card three times taller than its neighbour in the
 * other column, so the grid became a ragged masonry and the comparison the picker exists
 * for ("which of these two styles do I want?") was impossible — you were comparing how
 * much data each variant happened to fit, not the design.
 *
 * This keeps the candidate's identity and voice, but caps every list and clips long
 * prose, so each preview renders the same amount of section: it is a style plate, not a
 * miniature of the document. Deterministic by design — same counts for every template.
 */
const PREVIEW_ENTRY_LIMIT = 2;
const PREVIEW_SKILL_GROUPS = 2;
const PREVIEW_SKILLS_PER_GROUP = 6;

export function getSnippetStylePreviewData(realData: any) {
    const merged: any = getCanvasSnippetPreviewData(realData);

    const clipText = (value: any, limit: number): any => {
        if (typeof value !== 'string') return value;
        const flat = value.replace(/\s+/g, ' ').trim();
        return flat.length > limit ? `${flat.slice(0, limit).trimEnd()}…` : flat;
    };

    /**
     * Clip a rich-text field without breaking its markup.
     *
     * Descriptions arrive as HTML lists (`<ul><li>…</li></ul>`) from the editor and the
     * AI, so slicing the raw string at N characters would cut an <li> in half and the
     * preview would render a malformed fragment. Structure is kept and only two things
     * are reduced: how many list items survive, and how long each item's text is.
     */
    const clipRichText = (value: any, maxItems = 3, maxChars = 110): any => {
        if (typeof value !== 'string') return value;
        if (!/<[a-z][\s\S]*>/i.test(value)) return clipText(value, maxChars * maxItems);

        let kept = 0;
        const withItems = value.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_match, inner) => {
            kept += 1;
            if (kept > maxItems) return '';
            const plain = String(inner).replace(/<[^>]*>/g, ' ');
            return `<li>${clipText(plain, maxChars)}</li>`;
        });

        if (kept > 0) {
            // Drop a list wrapper that no longer has any items.
            return /<li\b/i.test(withItems) ? withItems : '';
        }

        return clipText(value.replace(/<[^>]*>/g, ' '), maxChars * 2);
    };

    const clipEntries = (list: any, count = PREVIEW_ENTRY_LIMIT) =>
        (Array.isArray(list) ? list.slice(0, count) : []).map((entry: any) => {
            if (!entry || typeof entry !== 'object') return entry;
            const next: any = { ...entry };
            if (typeof next.description === 'string') next.description = clipRichText(next.description);
            if (typeof next.summary === 'string') next.summary = clipRichText(next.summary);
            if (Array.isArray(next.highlights)) {
                next.highlights = next.highlights.slice(0, 3).map((h: any) => clipText(h, 110));
            }
            return next;
        });

    const skills = (Array.isArray(merged.skills) ? merged.skills.slice(0, PREVIEW_SKILL_GROUPS) : []).map((group: any) => {
        if (!group || typeof group !== 'object') return group;
        const list = Array.isArray(group.skills) ? group.skills.slice(0, PREVIEW_SKILLS_PER_GROUP) : group.skills;
        return {
            ...group,
            skills: list,
            levels: Array.isArray(group.levels) ? group.levels.slice(0, PREVIEW_SKILLS_PER_GROUP) : group.levels,
            skillsText: Array.isArray(list) ? list.join(', ') : clipText(group.skillsText, 110),
        };
    });

    return {
        ...merged,
        basics: {
            ...merged.basics,
            name: clipText(merged.basics?.name, 40),
            title: clipText(merged.basics?.title || merged.basics?.label, 52),
            summary: clipText(merged.basics?.summary, 190),
        },
        experience: clipEntries(merged.experience),
        education: clipEntries(merged.education),
        projects: clipEntries(merged.projects),
        certifications: clipEntries(merged.certifications),
        awards: clipEntries(merged.awards),
        publications: clipEntries(merged.publications),
        volunteer: clipEntries(merged.volunteer, 1),
        references: clipEntries(merged.references, 1),
        skills,
        languages: (Array.isArray(merged.languages) ? merged.languages : []).slice(0, 3),
        interests: (Array.isArray(merged.interests) ? merged.interests : []).slice(0, 5),
    };
}

export function getCanvasSnippetPreviewData(realData: any) {
    const mock: any = JSON.parse(JSON.stringify(MOCK_CANVAS_PREVIEW));
    if (!realData) return mock;

    const merged: any = {
        ...mock,
        ...realData,
        basics: { ...mock.basics, ...(realData.basics || {}) },
        sectionTitles: { ...mock.sectionTitles, ...(realData.sectionTitles || {}) },
        stats: { ...mock.stats, ...(realData.stats || {}) },
    };

    Object.keys(mock).forEach((key) => {
        if (key === 'basics' || key === 'sectionTitles' || key === 'stats' || key === 'metadata') return;
        if (!hasPreviewContent(realData[key])) {
            merged[key] = mock[key];
        }
    });

    if (!String(realData?.basics?.name || '').trim()) merged.basics.name = mock.basics.name;
    if (!String(realData?.basics?.title || realData?.basics?.label || '').trim()) merged.basics.title = mock.basics.title;
    if (!String(realData?.basics?.summary || '').trim()) merged.basics.summary = mock.basics.summary;

    return merged;
}
