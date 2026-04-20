# 🤖 AI Browser Agent

![AI Browser Agent Header](file:///C:/Users/randi/.gemini/antigravity/brain/c441358b-7055-4fcd-81c5-596f15dd0853/ai_browser_agent_header_1776686051594.png)

> **Autonomous AI agent that controls your browser via natural language commands.**

AI Browser Agent is a powerful Chrome extension that transforms your browser into an intelligent workspace. Instead of manually clicking and searching, you simply tell the agent what to do, and it executes the task autonomously.

---

## ✨ Key Features

- **🗣️ Natural Language Control**: Command your browser with simple English (e.g., "Find the cheapest flights to Tokyo" or "Summarize the latest news on AI").
- **🖥️ Integrated Side Panel**: A seamless, chat-like interface that stays with you as you browse.
- **🧠 Multi-Model Support**: Integrated with **OpenAI (GPT-4o)** and **OpenRouter**, allowing you to use cutting-edge models like Llama 3.2 Vision.
- **🤝 Human-in-the-Loop (HITL)**: Smart enough to recognize when it needs help (like CAPTCHAs or logins) and prompts you to take over before resuming.
- **📸 Visual Feedback**: See exactly what the agent is doing with real-time screenshots and progress logs.
- **🛡️ Secure API Management**: Your API keys are stored locally in your browser and never shared.

---

## 🚀 Getting Started

### 1. Installation
1. Clone this repository:
   ```bash
   git clone https://github.com/your-username/AI-Browser-Agent.git
   ```
2. Open Chrome and navigate to `chrome://extensions/`.
3. Enable **"Developer mode"** in the top right corner.
4. Click **"Load unpacked"** and select the `chrome-extension` folder inside this project.

### 2. Configuration
1. Click the **AI Browser Agent** icon in your extension bar to open the Side Panel.
2. Click the ⚙️ **Settings** button.
3. Enter your **OpenAI API Key** or **OpenRouter API Key**.
4. Select your preferred model (e.g., `gpt-4o-mini`).
5. Click **Save Settings**.

---

## 🛠️ How It Works

The agent uses a combination of advanced web technologies to provide a smooth automation experience:

- **Manifest V3**: Built on the latest Chrome Extension architecture.
- **Side Panel API**: Delivers a persistent, non-intrusive UI for task management.
- **Vision Models**: Uses Large Language Models with vision capabilities to "see" the webpage and decide on the next action.
- **Service Workers**: Handles background logic and API communication efficiently.

---

## 🎯 Example Tasks

- *“Find the current price of Bitcoin on Binance and tell me.”*
- *“Go to LinkedIn, search for 'Software Engineer' jobs in London, and list the first 3.”*
- *“Fill out this contact form with my saved details.”*
- *“Research the best coffee shops in Rome and save them to a list.”*

---

## ⚠️ Disclaimer

This tool is an experimental AI agent. While it is designed to be helpful and safe, it interacts with live websites. Please use it responsibly and monitor its actions, especially when navigating sensitive data.

---

## 🤝 Contributing

Contributions are welcome! Feel free to open an issue or submit a pull request if you have ideas for new features or improvements.

---

*Made with ❤️ for a more intelligent web.*
