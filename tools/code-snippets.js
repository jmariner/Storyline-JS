/*
 * Storyline Syntax Highlighting
 * This script enables syntax highlighting for code snippets in Storyline slides.
 *
 * To use, add this JavaScript code in a Slide Start trigger on the master slide, then
 * write "SYNTAX HIGHLIGHT: language" at the top of the text you want to highlight,
 * where "language" is the programming language (e.g. C++, Java, etc).
 *
 * Text boxes need to be "visible to accessibility tools" and have their Alternative Text blank so it
 * defaults to matching the contents of the text box.
 *
 * Text boxes should include the plain text version of the code snippet; if you run into issues with
 * lines being combined together, copy/paste to a plain text editor (Notepad) then back into Storyline
 * to reset the formatting.
 *
 * This script completely replaces the contents of the matching text boxes when triggered,
 * so any other formatting applied to the text box (background etc) will be lost.
 * Use other objects behind the text box if you want to preserve styling.
 *
 * This should work in preview mode, even when previewing only a single slide.
 */

// Theme ID from https://highlightjs.org/demo without "-min"
const THEME_ID = "vs";
const DEBUG = false;

(async () => {
	const HIGHLIGHT_SCRIPT_ID = "storyline-hljs-script";
	const HIGHLIGHT_THEME_ID = "storyline-hljs-theme";
	const HIGHLIGHT_SCRIPT_SRC =
		"https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/highlight.min.js";
	const HIGHLIGHT_THEME_SRC = `https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/${THEME_ID}.min.css`;
	const TARGET_SELECTOR = ".slide-object";
	const PREFIX_REGEX = /^\s*SYNTAX\s+HIGHLIGHT\s*:\s*(\S+)(?:\s+|$)/i;
	const INIT_FLAG_KEY = "__storylineSyntaxHighlightInitialized";
	const OBSERVER_KEY = "__storylineSyntaxHighlightObserver";
	const RETRY_DELAY_MS = 120;
	const MAX_RETRIES = 10;

	function debug(...args) {
		if (!DEBUG) return;
		console.warn("[Storyline Syntax Highlight]", ...args);
	}

	function loadScriptOnce(id, src) {
		const existing = document.getElementById(id);
		if (existing) {
			debug("Script already present", { id, src });
			return Promise.resolve();
		}

		debug("Loading script", { id, src });

		return new Promise((resolve, reject) => {
			const script = document.createElement("script");
			script.id = id;
			script.src = src;
			script.async = true;
			script.onload = () => resolve();
			script.onerror = () =>
				reject(new Error(`Failed to load script: ${src}`));
			document.head.appendChild(script);
		});
	}

	function loadStylesheetOnce(id, href) {
		if (document.getElementById(id)) {
			debug("Stylesheet already present", { id, href });
			return;
		}

		debug("Loading stylesheet", { id, href });

		const link = document.createElement("link");
		link.id = id;
		link.rel = "stylesheet";
		link.href = href;
		document.head.appendChild(link);
	}

	async function ensureHighlightJs() {
		if (window.hljs) {
			debug("highlight.js already available on window");
			return window.hljs;
		}

		loadStylesheetOnce(HIGHLIGHT_THEME_ID, HIGHLIGHT_THEME_SRC);
		await loadScriptOnce(HIGHLIGHT_SCRIPT_ID, HIGHLIGHT_SCRIPT_SRC);
		debug("highlight.js script load finished");

		if (!window.hljs)
			throw new Error(
				"highlight.js loaded but window.hljs is not available",
			);

		return window.hljs;
	}

	function extractCodeTextRaw(el) {
		const modelId = el.getAttribute("data-model-id");
		if (!modelId) return "";

		const accEl = document.getElementById(`acc-${modelId}`);
		if (!accEl) return "";

		const paragraphs = accEl.querySelectorAll("p");
		let rawText;

		if (paragraphs.length > 0) {
			const allLines = [];
			for (const p of Array.from(paragraphs)) {
				const linesInP = extractLinesFromParagraph(p);
				for (const line of linesInP)
					allLines.push(line.replace(/\u00a0/g, " ").trimEnd());
			}
			rawText = allLines.join("\n");
		} else {
			rawText = (accEl.innerText || accEl.textContent || "").trimEnd();
		}

		debug("Extracted raw text from acc element", {
			modelId,
			accId: `acc-${modelId}`,
			hasParagraphs: paragraphs.length > 0,
			rawPreview: rawText.slice(0, 120),
		});

		return normalizeFancyQuotes(rawText);
	}

	function normalizeFancyQuotes(text) {
		if (!text) return text;
		return text
			.replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'")
			.replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"');
	}

	function hasMarkerHintInAccAttr(el) {
		const accAttr = normalizeFancyQuotes(
			el.getAttribute("data-acc-text") || "",
		);
		return PREFIX_REGEX.test(accAttr);
	}

	function getRenderContainer(el) {
		return el.querySelector(".textlib-content-wrap") || el;
	}

	function hidePendingElement(el) {
		if (el.dataset.syntaxPendingHide === "true") return;

		const container = getRenderContainer(el);
		el.dataset.syntaxPendingHide = "true";
		el.dataset.syntaxPrevVisibility = container.style.visibility || "";
		container.style.visibility = "hidden";
	}

	function showPendingElement(el) {
		if (el.dataset.syntaxPendingHide !== "true") return;

		const container = getRenderContainer(el);
		container.style.visibility = el.dataset.syntaxPrevVisibility || "";
		delete el.dataset.syntaxPendingHide;
		delete el.dataset.syntaxPrevVisibility;
	}

	function extractLinesFromParagraph(p) {
		const lines = [];
		let currentLine = "";

		for (const node of p.childNodes) {
			if (node.nodeType === Node.ELEMENT_NODE && node.nodeName === "BR") {
				lines.push(currentLine);
				currentLine = "";
			} else {
				currentLine += node.innerText || node.textContent || "";
			}
		}
		if (currentLine) {
			lines.push(currentLine);
		}

		return lines;
	}

	function stripMarkerFromAccElement(slideObjectEl) {
		const modelId = slideObjectEl.getAttribute("data-model-id");
		if (!modelId) return;

		const accEl = document.getElementById(`acc-${modelId}`);
		if (!accEl) return;

		const candidateContainers = [...accEl.querySelectorAll("p"), accEl];

		for (const container of candidateContainers) {
			const containerText = container.textContent || "";
			if (!PREFIX_REGEX.test(containerText)) continue;

			const walker = document.createTreeWalker(
				container,
				NodeFilter.SHOW_TEXT,
			);
			while (walker.nextNode()) {
				const textNode = walker.currentNode;
				const currentValue = textNode.nodeValue || "";
				const cleanedValue = currentValue
					.replace(PREFIX_REGEX, "")
					.trimStart();

				if (cleanedValue === currentValue) continue;

				textNode.nodeValue = cleanedValue;

				if (
					container !== accEl &&
					(container.textContent || "").trim() === ""
				)
					container.remove();

				debug("Removed marker from acc element text", {
					modelId,
					accId: `acc-${modelId}`,
				});
				return;
			}
		}

		debug("Removed marker from acc element text", {
			modelId,
			accId: `acc-${modelId}`,
			removed: false,
		});
	}

	function getOriginalFontSize(container) {
		const firstSpan = container.querySelector("span");
		if (firstSpan) {
			const inlineSize = firstSpan.style?.fontSize;
			if (inlineSize) return inlineSize;
		}

		const firstText = container.querySelector("text");
		if (firstText) {
			const attrSize = firstText.getAttribute("font-size");
			if (attrSize) return attrSize;
		}

		return "";
	}

	function renderHighlightedCode(el, highlightedHtml, language) {
		const container = getRenderContainer(el);
		const sourceFontSize = getOriginalFontSize(container);
		if (sourceFontSize) container.style.fontSize = sourceFontSize;

		container.innerHTML = `<pre class="storyline-hljs-pre"><code class="hljs language-${language}">${highlightedHtml}</code></pre>`;

		const pre = container.querySelector("pre.storyline-hljs-pre");
		if (pre) {
			pre.style.margin = "0";
			pre.style.whiteSpace = "pre";
			pre.style.width = "100%";
			pre.style.boxSizing = "border-box";
			pre.style.tabSize = "4";
		}

		const code = container.querySelector("code.hljs");
		if (code) {
			code.style.padding = "0";
			code.style.backgroundColor = "transparent";
		}
	}

	function isBraceLanguage(language) {
		const braceLanguages = new Set([
			"c",
			"h",
			"cpp",
			"c++",
			"cc",
			"cxx",
			"hpp",
			"hxx",
			"java",
			"javascript",
			"js",
			"typescript",
			"ts",
			"c#",
			"cs",
			"go",
			"rust",
			"php",
		]);

		return braceLanguages.has(String(language || "").toLowerCase());
	}

	function countBracesOutsideStrings(line) {
		let openCount = 0;
		let closeCount = 0;
		let openParenCount = 0;
		let closeParenCount = 0;
		let inSingleQuote = false;
		let inDoubleQuote = false;
		let inTemplate = false;
		let escaped = false;

		for (let i = 0; i < line.length; i += 1) {
			const ch = line[i];
			const next = i + 1 < line.length ? line[i + 1] : "";

			if (!inSingleQuote && !inDoubleQuote && !inTemplate) {
				if (ch === "/" && next === "/") break;
			}

			if (escaped) {
				escaped = false;
				continue;
			}

			if (ch === "\\") {
				escaped = true;
				continue;
			}

			if (!inDoubleQuote && !inTemplate && ch === "'") {
				inSingleQuote = !inSingleQuote;
				continue;
			}

			if (!inSingleQuote && !inTemplate && ch === '"') {
				inDoubleQuote = !inDoubleQuote;
				continue;
			}

			if (!inSingleQuote && !inDoubleQuote && ch === "`") {
				inTemplate = !inTemplate;
				continue;
			}

			if (inSingleQuote || inDoubleQuote || inTemplate) continue;

			if (ch === "{") openCount += 1;
			else if (ch === "}") closeCount += 1;
			else if (ch === "(") openParenCount += 1;
			else if (ch === ")") closeParenCount += 1;
		}

		return { openCount, closeCount, openParenCount, closeParenCount };
	}

	function reindentPreservingContent(codeText, language) {
		if (!isBraceLanguage(language)) return codeText;

		const lang = String(language || "").toLowerCase();
		const isCppFamily = [
			"c++",
			"cpp",
			"cc",
			"cxx",
			"h",
			"hpp",
			"hxx",
		].includes(lang);

		const lines = codeText.replace(/\r\n?/g, "\n").split("\n");
		let indentLevel = 0;
		let parenDepth = 0;
		const tab = "\t";
		const result = [];
		let accessSectionBaseIndent = null;

		for (const line of lines) {
			const content = line.trimStart();

			if (content.length === 0) {
				result.push("");
				continue;
			}

			const startsWithClosingBrace = /^\}/.test(content);
			const baseIndentLevel = startsWithClosingBrace
				? Math.max(0, indentLevel - 1)
				: indentLevel;

			const isAccessSpecifier =
				isCppFamily &&
				/^(?:public|private|protected)\s*:/.test(content);

			const inAccessSection =
				accessSectionBaseIndent !== null &&
				!startsWithClosingBrace &&
				baseIndentLevel >= accessSectionBaseIndent &&
				!isAccessSpecifier;

			const lineIndentLevel = inAccessSection
				? baseIndentLevel + 1
				: baseIndentLevel;

			const startsWithClosingParen = /^\)/.test(content);
			const continuationIndentLevel =
				parenDepth > 0 && !startsWithClosingParen ? 1 : 0;
			const finalIndentLevel = lineIndentLevel + continuationIndentLevel;

			result.push(tab.repeat(finalIndentLevel) + content);

			if (isAccessSpecifier) accessSectionBaseIndent = baseIndentLevel;

			const { openCount, closeCount, openParenCount, closeParenCount } =
				countBracesOutsideStrings(content);
			indentLevel = Math.max(0, indentLevel + openCount - closeCount);
			parenDepth = Math.max(
				0,
				parenDepth + openParenCount - closeParenCount,
			);

			if (
				accessSectionBaseIndent !== null &&
				indentLevel < accessSectionBaseIndent
			)
				accessSectionBaseIndent = null;
		}

		return result.join("\n");
	}

	function processTargets(targets, hljs) {
		let processedCount = 0;

		for (const el of [...targets]) {
			if (el.dataset.syntaxHighlighted === "true") {
				debug("Skipping already-highlighted element", el);
				continue;
			}

			const markerHint = hasMarkerHintInAccAttr(el);
			if (markerHint) hidePendingElement(el);

			const rawText = extractCodeTextRaw(el);
			const match = rawText.match(PREFIX_REGEX);

			if (!match) {
				maybeRetryUnreadyElement(el, rawText, hljs, markerHint);
				debug("Skipping element without marker", el);
				continue;
			}

			const language = match[1].trim();
			debug("Found marker", {
				el,
				language,
				rawPreview: rawText.slice(0, 100),
			});

			const codeText = rawText.replace(PREFIX_REGEX, "").trimStart();
			if (!codeText) {
				debug("Skipping element with empty code text", {
					el,
					language,
				});
				continue;
			}

			const container = getRenderContainer(el);
			const previousVisibility =
				el.dataset.syntaxPendingHide === "true"
					? el.dataset.syntaxPrevVisibility || ""
					: container.style.visibility;
			const previousInnerHtml = container.innerHTML;
			const previousFontSize = container.style.fontSize;
			container.style.visibility = "hidden";

			try {
				let highlighted;
				const indentedCodeText = reindentPreservingContent(
					codeText,
					language,
				);
				if (hljs.getLanguage(language)) {
					highlighted = hljs.highlight(indentedCodeText, {
						language,
						ignoreIllegals: true,
					}).value;
				} else {
					debug("Language not registered; using auto-detect", {
						el,
						language,
					});
					highlighted = hljs.highlightAuto(indentedCodeText).value;
				}

				renderHighlightedCode(el, highlighted, language);

				if (!container.querySelector("pre.storyline-hljs-pre"))
					throw new Error("Highlighted output missing after render");

				stripMarkerFromAccElement(el);
				container.style.visibility = previousVisibility;
				showPendingElement(el);
				el.dataset.syntaxHighlighted = "true";
				processedCount += 1;
				debug("Highlighted element", {
					el,
					language,
					outputLength: highlighted.length,
				});
			} catch (renderErr) {
				container.innerHTML = previousInnerHtml;
				container.style.fontSize = previousFontSize;
				container.style.visibility = previousVisibility;
				showPendingElement(el);
				debug("Highlight render failed; restored original content", {
					el,
					language,
					error: String(renderErr),
				});
			}
		}

		return { processedCount, candidateCount: targets.length };
	}

	function maybeRetryUnreadyElement(el, rawText, hljs, markerHint) {
		if (!markerHint) {
			showPendingElement(el);
			return;
		}

		if (rawText.trim().length > 0) return;

		const retryCount = Number.parseInt(
			el.dataset.syntaxRetryCount || "0",
			10,
		);
		if (retryCount >= MAX_RETRIES) {
			showPendingElement(el);
			return;
		}

		if (el.dataset.syntaxRetryPending === "true") return;

		el.dataset.syntaxRetryPending = "true";
		el.dataset.syntaxRetryCount = String(retryCount + 1);

		setTimeout(() => {
			el.dataset.syntaxRetryPending = "false";

			if (!el.isConnected) return;

			if (el.dataset.syntaxHighlighted === "true") return;

			processTargets([el], hljs);
		}, RETRY_DELAY_MS);

		debug("Scheduled retry for marker check", {
			el,
			retry: retryCount + 1,
			retryDelayMs: RETRY_DELAY_MS,
		});
	}

	function processSlideObjects(scopeEl, hljs) {
		const targets = scopeEl.querySelectorAll(TARGET_SELECTOR);
		return processTargets(targets, hljs);
	}

	debug("Trigger started", { href: location.href });

	if (window[INIT_FLAG_KEY]) {
		debug("Already initialized; observer is active");
		return;
	}

	const hljs = await ensureHighlightJs();

	let initialProcessedCount = 0;
	let initialCandidateCount = 0;
	const existingObjects = document.querySelectorAll(TARGET_SELECTOR);
	const initialResult = processTargets(existingObjects, hljs);
	initialProcessedCount += initialResult.processedCount;
	initialCandidateCount += initialResult.candidateCount;

	const observer = new MutationObserver((mutations) => {
		for (const mutation of mutations) {
			for (const node of mutation.addedNodes) {
				if (!(node instanceof Element)) continue;

				if (node.matches(TARGET_SELECTOR)) processTargets([node], hljs);

				if (typeof node.querySelectorAll === "function")
					processSlideObjects(node, hljs);
			}
		}
	});

	observer.observe(document.body, { childList: true, subtree: true });
	window[OBSERVER_KEY] = observer;
	window[INIT_FLAG_KEY] = true;

	debug("Trigger complete", {
		initialObjectCount: existingObjects.length,
		processedCount: initialProcessedCount,
		candidateCount: initialCandidateCount,
		observerActive: true,
	});
})().catch((err) => {
	console.error("[Storyline Syntax Highlight]", err);
});
