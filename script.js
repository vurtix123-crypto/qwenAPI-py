/**
 * FreeQwen Client - Логика чата и streaming
 * ES6+ модульная структура
 */

// ============================================
// Глобальное состояние приложения
// ============================================
const AppState = {
    // Настройки
    settings: {
        baseURL: 'http://localhost:3264/api',
        apiKey: '',
        theme: 'dark'
    },
    
    // Состояние чата
    chat: {
        messages: [],           // История сообщений
        currentModel: '',       // Выбранная модель
        availableModels: [],    // Доступные модели
        isStreaming: false,     // Идёт ли генерация
        lastUserMessage: '',    // Последнее сообщение пользователя (для регенерации)
        chatId: null,           // ID текущего чата
        parentId: null          // ID родительского сообщения
    },
    
    // Элементы DOM
    elements: {},
    
    // Изображение
    currentImage: null
};

// ============================================
// Инициализация приложения
// ============================================
async function init() {
    console.log('[DEBUG] Инициализация приложения');
    
    // Кэширование DOM элементов
    cacheElements();
    
    // Загрузка настроек из localStorage
    loadSettings();
    
    // Применение темы
    applyTheme(AppState.settings.theme);
    
    // Настройка обработчиков событий
    setupEventListeners();
    
    // Загрузка списка моделей
    await loadModels();
    
    // Восстановление черновика из sessionStorage
    restoreDraft();
    
    console.log('[DEBUG] Инициализация завершена');
}

// ============================================
// Кэширование DOM элементов
// ============================================
function cacheElements() {
    AppState.elements = {
        // Шапка
        statusIndicator: document.getElementById('status-indicator'),
        modelSelect: document.getElementById('model-select'),
        modelSearchWrapper: document.getElementById('model-search-wrapper'),
        modelSearch: document.getElementById('model-search'),
        modelSearchResults: document.getElementById('model-search-results'),
        newChatBtn: document.getElementById('new-chat-btn'),
        settingsBtn: document.getElementById('settings-btn'),
        
        // Чат
        chatContainer: document.getElementById('chat-container'),
        chatMessages: document.getElementById('chat-messages'),
        typingIndicator: document.getElementById('typing-indicator'),
        
        // Ввод
        inputArea: document.getElementById('input-area'),
        messageInput: document.getElementById('message-input'),
        attachBtn: document.getElementById('attach-btn'),
        fileInput: document.getElementById('file-input'),
        sendBtn: document.getElementById('send-btn'),
        stopBtn: document.getElementById('stop-btn'),
        imagePreviewContainer: document.getElementById('image-preview-container'),
        imagePreview: document.getElementById('image-preview'),
        removeImageBtn: document.getElementById('remove-image-btn'),
        
        // Модальное окно
        settingsModal: document.getElementById('settings-modal'),
        modalBackdrop: document.getElementById('modal-backdrop'),
        closeModalBtn: document.getElementById('close-modal-btn'),
        baseUrlInput: document.getElementById('base-url-input'),
        apiKeyInput: document.getElementById('api-key-input'),
        themeBtns: document.querySelectorAll('.theme-btn'),
        saveSettingsBtn: document.getElementById('save-settings-btn')
    };
}

// ============================================
// Загрузка настроек
// ============================================
function loadSettings() {
    const saved = localStorage.getItem('freeqwen_settings');
    if (saved) {
        try {
            AppState.settings = { ...AppState.settings, ...JSON.parse(saved) };
            console.log('[DEBUG] Настройки загружены:', AppState.settings);
        } catch (e) {
            console.error('[DEBUG] Ошибка загрузки настроек:', e);
        }
    }
    
    // Заполнение полей настроек
    AppState.elements.baseUrlInput.value = AppState.settings.baseURL;
    AppState.elements.apiKeyInput.value = AppState.settings.apiKey;
}

// ============================================
// Сохранение настроек
// ============================================
function saveSettings() {
    AppState.settings.baseURL = AppState.elements.baseUrlInput.value.trim();
    AppState.settings.apiKey = AppState.elements.apiKeyInput.value.trim();
    
    localStorage.setItem('freeqwen_settings', JSON.stringify(AppState.settings));
    console.log('[DEBUG] Настройки сохранены');
    
    // Обновление настроек в Python
    if (window.pywebview) {
        window.pywebview.api.set_settings(AppState.settings.baseURL, AppState.settings.apiKey);
    }
    
    // Перезагрузка моделей с новым URL
    loadModels();
}

// ============================================
// Применение темы
// ============================================
function applyTheme(theme) {
    AppState.settings.theme = theme;
    document.documentElement.setAttribute('data-theme', theme);
    
    AppState.elements.themeBtns.forEach(btn => {
        btn.classList.toggle('active', btn.dataset.theme === theme);
    });
    
    localStorage.setItem('freeqwen_theme', theme);
    console.log('[DEBUG] Тема применена:', theme);
}

// ============================================
// Настройка обработчиков событий
// ============================================
function setupEventListeners() {
    const el = AppState.elements;
    
    // Отправка сообщения
    el.sendBtn.addEventListener('click', sendMessage);
    el.messageInput.addEventListener('keydown', handleInputKeydown);
    el.messageInput.addEventListener('input', autoResizeTextarea);
    
    // Остановка генерации
    el.stopBtn.addEventListener('click', abortStream);
    
    // Новый чат
    el.newChatBtn.addEventListener('click', startNewChat);
    
    // Настройки
    el.settingsBtn.addEventListener('click', openSettings);
    el.closeModalBtn.addEventListener('click', closeSettings);
    el.modalBackdrop.addEventListener('click', closeSettings);
    el.saveSettingsBtn.addEventListener('click', saveAndCloseSettings);
    
    // Тема
    el.themeBtns.forEach(btn => {
        btn.addEventListener('click', () => applyTheme(btn.dataset.theme));
    });
    
    // Изображения
    el.attachBtn.addEventListener('click', () => el.fileInput.click());
    el.fileInput.addEventListener('change', handleFileSelect);
    el.removeImageBtn.addEventListener('click', removeImage);
    
    // Поиск моделей
    el.modelSelect.addEventListener('focus', showModelSearch);
    el.modelSelect.addEventListener('blur', () => {
        setTimeout(() => hideModelSearch(), 200);
    });
    el.modelSearch.addEventListener('input', filterModels);
    el.modelSearch.addEventListener('keydown', handleModelSearchKeydown);
    
    // Автофокус на поле ввода
    el.messageInput.focus();
}

// ============================================
// Загрузка списка моделей
// ============================================
async function loadModels() {
    const el = AppState.elements;
    
    console.log('[DEBUG] Загрузка моделей...');
    updateStatus('loading');
    
    try {
        if (window.pywebview) {
            const result = await window.pywebview.api.get_models();
            
            if (result.success) {
                AppState.chat.availableModels = result.models || [];
                populateModelSelect(result.models);
                updateStatus('connected');
                console.log('[DEBUG] Моделей загружено:', result.models.length);
            } else {
                showErrorInChat(result.error || 'Не удалось загрузить модели');
                updateStatus('error');
                console.error('[DEBUG] Ошибка загрузки моделей:', result.error);
            }
        } else {
            // Режим отладки без pywebview
            console.warn('[DEBUG] pywebview недоступен, используем тестовые данные');
            const testModels = [
                { id: 'qwen-max', name: 'Qwen Max' },
                { id: 'qwen-plus', name: 'Qwen Plus' },
                { id: 'qwen-turbo', name: 'Qwen Turbo' },
                { id: 'qwen3.5-72b', name: 'Qwen 3.5 72B' },
                { id: 'qwen3-coder', name: 'Qwen Coder' },
                { id: 'qwq-32b', name: 'QWQ 32B' }
            ];
            AppState.chat.availableModels = testModels;
            populateModelSelect(testModels);
            updateStatus('connected');
        }
    } catch (e) {
        console.error('[DEBUG] Исключение при загрузке моделей:', e);
        updateStatus('error');
        showErrorInChat('Ошибка подключения к серверу');
    }
}

// ============================================
// Заполнение селектора моделей
// ============================================
function populateModelSelect(models) {
    const el = AppState.elements;
    el.modelSelect.innerHTML = '';
    
    // Категории моделей
    const categories = {
        'qwen-max': 'Флагманские',
        'qwen-plus': 'Сбалансированные',
        'qwen-turbo': 'Быстрые',
        'qwen3': 'Qwen 3.x',
        'qwen2.5': 'Qwen 2.5',
        'qwen-coder': 'Кодинг',
        'qwq': 'Рассуждение',
        'vl': 'Визион'
    };
    
    // Группировка моделей
    const grouped = {};
    models.forEach(model => {
        const id = model.id || model.name || '';
        let category = 'Другие';
        
        for (const [key, label] of Object.entries(categories)) {
            if (id.toLowerCase().includes(key.toLowerCase())) {
                category = label;
                break;
            }
        }
        
        if (!grouped[category]) {
            grouped[category] = [];
        }
        grouped[category].push(model);
    });
    
    // Создание опций
    let hasSelected = false;
    for (const [category, modelsInCat] of Object.entries(grouped)) {
        if (category !== 'Другие') {
            const optgroup = document.createElement('optgroup');
            optgroup.label = category;
            
            modelsInCat.forEach(model => {
                const id = model.id || model.name || '';
                const name = model.name || model.id || '';
                const option = document.createElement('option');
                option.value = id;
                option.textContent = name;
                
                // Восстановление выбранной модели
                if (!hasSelected && AppState.chat.currentModel === id) {
                    option.selected = true;
                    hasSelected = true;
                }
                
                optgroup.appendChild(option);
            });
            
            el.modelSelect.appendChild(optgroup);
        }
    }
    
    // Другие модели
    if (grouped['Другие']) {
        const optgroup = document.createElement('optgroup');
        optgroup.label = 'Другие';
        grouped['Другие'].forEach(model => {
            const option = document.createElement('option');
            option.value = model.id || model.name || '';
            option.textContent = model.name || model.id || '';
            optgroup.appendChild(option);
        });
        el.modelSelect.appendChild(optgroup);
    }
    
    // Выбор первой модели если не выбрано
    if (!hasSelected && el.modelSelect.options.length > 0) {
        el.modelSelect.selectedIndex = 0;
        AppState.chat.currentModel = el.modelSelect.value;
        saveModelSelection(AppState.chat.currentModel);
    }
    
    // Обработчик изменения модели
    el.modelSelect.addEventListener('change', () => {
        AppState.chat.currentModel = el.modelSelect.value;
        saveModelSelection(AppState.chat.currentModel);
        console.log('[DEBUG] Модель выбрана:', AppState.chat.currentModel);
    });
}

// ============================================
// Сохранение выбора модели
// ============================================
function saveModelSelection(modelId) {
    localStorage.setItem('freeqwen_model', modelId);
    AppState.chat.currentModel = modelId;
}

// ============================================
// Поиск моделей
// ============================================
function showModelSearch() {
    const el = AppState.elements;
    el.modelSearchWrapper.style.display = 'block';
    el.modelSearch.value = '';
    el.modelSearch.focus();
    filterModels();
}

function hideModelSearch() {
    AppState.elements.modelSearchWrapper.style.display = 'none';
}

function filterModels() {
    const query = AppState.elements.modelSearch.value.toLowerCase();
    const results = AppState.elements.modelSearchResults;
    results.innerHTML = '';
    
    const filtered = AppState.chat.availableModels.filter(model => {
        const id = (model.id || '').toLowerCase();
        const name = (model.name || '').toLowerCase();
        return id.includes(query) || name.includes(query);
    });
    
    filtered.forEach(model => {
        const li = document.createElement('li');
        li.textContent = model.name || model.id || '';
        li.addEventListener('click', () => {
            const modelId = model.id || model.name || '';
            AppState.elements.modelSelect.value = modelId;
            AppState.chat.currentModel = modelId;
            saveModelSelection(modelId);
            hideModelSearch();
            AppState.elements.modelSelect.focus();
        });
        results.appendChild(li);
    });
}

function handleModelSearchKeydown(e) {
    if (e.key === 'Enter') {
        const firstResult = AppState.elements.modelSearchResults.querySelector('li');
        if (firstResult) {
            firstResult.click();
        }
    } else if (e.key === 'Escape') {
        hideModelSearch();
        AppState.elements.modelSelect.focus();
    }
}

// ============================================
// Отправка сообщения
// ============================================
async function sendMessage() {
    const el = AppState.elements;
    const text = el.messageInput.value.trim();
    
    // Валидация
    if (!text && !AppState.currentImage) {
        console.log('[DEBUG] Пустое сообщение');
        return;
    }
    
    if (!AppState.chat.currentModel) {
        showErrorInChat('Выберите модель для отправки');
        return;
    }
    
    if (AppState.chat.isStreaming) {
        console.log('[DEBUG] Генерация уже идёт');
        return;
    }
    
    console.log('[DEBUG] Отправка сообщения:', text.substring(0, 50) + '...');
    
    // Сохранение последнего сообщения пользователя
    AppState.chat.lastUserMessage = text;
    
    // Добавление сообщения пользователя в чат
    addMessageToUI('user', text, AppState.currentImage);
    
    // Добавление в историю
    AppState.chat.messages.push({
        role: 'user',
        content: text
    });
    
    // Сохранение черновика
    saveDraft(text);
    
    // Очистка ввода
    el.messageInput.value = '';
    autoResizeTextarea();
    removeImage();
    
    // Показ индикатора печати
    setStreamingState(true);
    
    // Создание пустого сообщения ассистента
    const assistantMessageId = addMessageToUI('assistant', '');
    
    try {
        if (window.pywebview) {
            await window.pywebview.api.send_message_stream(
                text,
                AppState.chat.currentModel,
                AppState.chat.messages,
                AppState.currentImage
            );
        } else {
            // Тестовый режим
            await simulateStreaming(assistantMessageId);
        }
    } catch (e) {
        console.error('[DEBUG] Ошибка отправки:', e);
        showErrorInChat('Ошибка при отправке сообщения');
        setStreamingState(false);
    }
}

// ============================================
// Обработка клавиатуры в поле ввода
// ============================================
function handleInputKeydown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
    }
}

// ============================================
// Автоматическое изменение размера textarea
// ============================================
function autoResizeTextarea() {
    const el = AppState.elements.messageInput;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 150) + 'px';
}

// ============================================
// Обработка стриминга
// ============================================
let currentAssistantContent = '';
let currentAssistantMessageId = null;

// Глобальная функция для получения из Python
window.handleStreamChunk = function(content) {
    console.log('[DEBUG] Получен чанк:', content.substring(0, 50) + '...');
    
    currentAssistantContent += content;
    updateAssistantMessage(currentAssistantContent);
    
    // Авто-скролл
    scrollToBottom();
};

window.handleStreamError = function(error) {
    console.error('[DEBUG] Ошибка стриминга:', error);
    showErrorInChat(error);
    setStreamingState(false);
};

function updateAssistantMessage(content) {
    const messageId = currentAssistantMessageId;
    if (!messageId) return;
    
    const messageEl = document.getElementById(messageId);
    if (!messageEl) return;
    
    const contentEl = messageEl.querySelector('.message-content');
    if (!contentEl) return;
    
    // Рендеринг Markdown
    contentEl.innerHTML = renderMarkdown(content);
    highlightCodeBlocks(contentEl);
}

// ============================================
// Прерывание стриминга
// ============================================
function abortStream() {
    console.log('[DEBUG] Прерывание стриминга');
    
    if (window.pywebview) {
        window.pywebview.api.abort_stream();
    }
    
    setStreamingState(false);
    currentAssistantContent = '';
    currentAssistantMessageId = null;
}

// ============================================
// Установка состояния стриминга
// ============================================
function setStreamingState(isStreaming) {
    const el = AppState.elements;
    AppState.chat.isStreaming = isStreaming;
    
    if (isStreaming) {
        el.typingIndicator.style.display = 'flex';
        el.sendBtn.style.display = 'none';
        el.stopBtn.style.display = 'flex';
        el.messageInput.disabled = true;
        scrollToBottom();
    } else {
        el.typingIndicator.style.display = 'none';
        el.sendBtn.style.display = 'flex';
        el.stopBtn.style.display = 'none';
        el.messageInput.disabled = false;
        el.messageInput.focus();
        
        // Добавление сообщения в историю
        if (currentAssistantContent) {
            AppState.chat.messages.push({
                role: 'assistant',
                content: currentAssistantContent
            });
        }
        
        currentAssistantContent = '';
        currentAssistantMessageId = null;
        
        // Очистка черновика
        clearDraft();
    }
    
    scrollToBottom();
}

// ============================================
// Добавление сообщения в UI
// ============================================
function addMessageToUI(role, content, imageData = null) {
    const el = AppState.elements.chatMessages;
    
    // Удаление приветствия если есть
    const welcome = el.querySelector('.welcome-message');
    if (welcome) {
        welcome.remove();
    }
    
    const messageId = 'msg-' + Date.now();
    const messageDiv = document.createElement('div');
    messageDiv.className = `message ${role}`;
    messageDiv.id = messageId;
    
    const avatar = role === 'user' ? '👤' : '🤖';
    
    let imageHtml = '';
    if (imageData) {
        imageHtml = `<img src="${imageData}" alt="Attached image" style="max-width: 300px; border-radius: 8px; margin-bottom: 8px;">`;
    }
    
    const contentHtml = role === 'user' 
        ? escapeHtml(content) 
        : renderMarkdown(content);
    
    messageDiv.innerHTML = `
        <div class="message-avatar">${avatar}</div>
        <div class="message-content">
            ${imageHtml}
            <div class="text-content">${contentHtml}</div>
            ${role === 'assistant' && content ? `
                <div class="message-actions">
                    <button class="action-btn" onclick="copyMessage('${messageId}')">Копировать</button>
                    <button class="action-btn" onclick="regenerateLast()">Перегенерировать</button>
                </div>
            ` : ''}
        </div>
    `;
    
    el.appendChild(messageDiv);
    
    if (role === 'assistant' && content) {
        highlightCodeBlocks(messageDiv);
        currentAssistantMessageId = messageId;
    }
    
    scrollToBottom();
    
    return messageId;
}

// ============================================
// Рендеринг Markdown
// ============================================
function renderMarkdown(text) {
    if (!text) return '';
    
    try {
        if (window.marked) {
            return marked.parse(text, {
                breaks: true,
                gfm: true,
                headerIds: false,
                mangle: false
            });
        }
    } catch (e) {
        console.error('[DEBUG] Ошибка рендеринга Markdown:', e);
    }
    
    // Fallback: простой текст
    return escapeHtml(text).replace(/\n/g, '<br>');
}

// ============================================
// Подсветка кода
// ============================================
function highlightCodeBlocks(container) {
    if (window.hljs) {
        container.querySelectorAll('pre code').forEach(block => {
            hljs.highlightElement(block);
        });
    }
}

// ============================================
// Экранирование HTML
// ============================================
function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// ============================================
// Копирование сообщения
// ============================================
window.copyMessage = function(messageId) {
    const messageEl = document.getElementById(messageId);
    if (!messageEl) return;
    
    const contentEl = messageEl.querySelector('.text-content');
    if (!contentEl) return;
    
    const text = contentEl.innerText;
    
    navigator.clipboard.writeText(text).then(() => {
        console.log('[DEBUG] Сообщение скопировано');
        showNotification('Скопировано в буфер обмена');
    }).catch(err => {
        console.error('[DEBUG] Ошибка копирования:', err);
    });
};

// ============================================
// Регенерация последнего ответа
// ============================================
window.regenerateLast = function() {
    console.log('[DEBUG] Регенерация последнего ответа');
    
    // Удаление последнего сообщения ассистента
    const messages = AppState.elements.chatMessages.querySelectorAll('.message.assistant');
    if (messages.length > 0) {
        const lastMsg = messages[messages.length - 1];
        lastMsg.remove();
    }
    
    // Удаление из истории
    for (let i = AppState.chat.messages.length - 1; i >= 0; i--) {
        if (AppState.chat.messages[i].role === 'assistant') {
            AppState.chat.messages.splice(i, 1);
            break;
        }
    }
    
    // Повторная отправка последнего сообщения пользователя
    if (AppState.chat.lastUserMessage) {
        AppState.elements.messageInput.value = AppState.chat.lastUserMessage;
        sendMessage();
    }
};

// ============================================
// Новый чат
// ============================================
function startNewChat() {
    console.log('[DEBUG] Новый чат');
    
    // Сброс в Python
    if (window.pywebview) {
        window.pywebview.api.new_chat();
    }
    
    // Очистка UI
    AppState.elements.chatMessages.innerHTML = `
        <div class="welcome-message">
            <div class="welcome-icon">💬</div>
            <h2>Добро пожаловать в FreeQwen Client</h2>
            <p>Выберите модель и начните диалог</p>
        </div>
    `;
    
    // Очистка истории
    AppState.chat.messages = [];
    AppState.chat.lastUserMessage = '';
    currentAssistantContent = '';
    currentAssistantMessageId = null;
    
    // Прерывание стриминга если идёт
    if (AppState.chat.isStreaming) {
        abortStream();
    }
    
    clearDraft();
}

// ============================================
// Обработка изображений
// ============================================
function handleFileSelect(e) {
    const file = e.target.files[0];
    if (!file) return;
    
    // Проверка типа файла
    if (!file.type.startsWith('image/')) {
        showErrorInChat('Пожалуйста, выберите изображение');
        return;
    }
    
    // Проверка размера (макс 10MB)
    if (file.size > 10 * 1024 * 1024) {
        showErrorInChat('Изображение слишком большое (макс 10MB)');
        return;
    }
    
    const reader = new FileReader();
    reader.onload = function(event) {
        AppState.currentImage = event.target.result;
        showImagePreview(AppState.currentImage);
    };
    reader.onerror = function() {
        showErrorInChat('Ошибка чтения файла');
    };
    reader.readAsDataURL(file);
}

function showImagePreview(dataUrl) {
    const el = AppState.elements;
    el.imagePreview.src = dataUrl;
    el.imagePreviewContainer.style.display = 'block';
}

function removeImage() {
    AppState.currentImage = null;
    AppState.elements.fileInput.value = '';
    AppState.elements.imagePreviewContainer.style.display = 'none';
}

// ============================================
// Настройки
// ============================================
function openSettings() {
    AppState.elements.settingsModal.showModal();
}

function closeSettings() {
    AppState.elements.settingsModal.close();
}

function saveAndCloseSettings() {
    saveSettings();
    closeSettings();
    showNotification('Настройки сохранены');
}

// ============================================
// Статус подключения
// ============================================
function updateStatus(status) {
    const el = AppState.elements.statusIndicator;
    el.className = 'status-indicator';
    
    switch (status) {
        case 'connected':
            el.classList.add('connected');
            el.title = 'Подключено';
            break;
        case 'loading':
            el.title = 'Подключение...';
            break;
        case 'error':
            el.classList.add('error');
            el.title = 'Ошибка подключения';
            break;
        default:
            el.title = 'Статус неизвестен';
    }
}

// ============================================
// Показ ошибки в чате
// ============================================
function showErrorInChat(message) {
    const el = AppState.elements.chatMessages;
    
    const errorDiv = document.createElement('div');
    errorDiv.className = 'error-message';
    errorDiv.textContent = message;
    
    el.appendChild(errorDiv);
    scrollToBottom();
    
    // Удаление через 5 секунд
    setTimeout(() => errorDiv.remove(), 5000);
}

// ============================================
// Уведомления
// ============================================
function showNotification(message) {
    // Простая реализация через console.log
    console.log('[NOTIFICATION]', message);
}

// ============================================
// Авто-скролл
// ============================================
function scrollToBottom() {
    const el = AppState.elements.chatMessages;
    el.scrollTop = el.scrollHeight;
}

// ============================================
// Черновик сообщения
// ============================================
function saveDraft(text) {
    if (text) {
        sessionStorage.setItem('freeqwen_draft', text);
    }
}

function restoreDraft() {
    const draft = sessionStorage.getItem('freeqwen_draft');
    if (draft) {
        AppState.elements.messageInput.value = draft;
        autoResizeTextarea();
    }
}

function clearDraft() {
    sessionStorage.removeItem('freeqwen_draft');
}

// ============================================
// Тестовый режим (без pywebview)
// ============================================
async function simulateStreaming(messageId) {
    const testResponses = [
        "Это тестовый ответ в режиме отладки. Для реальной работы запустите сервер FreeQwenApi.",
        "Привет! Я симулированный ответ. Подключите реальный API для полноценной работы.",
        "Тестовое сообщение. Убедитесь, что сервер FreeQwenApi запущен на http://localhost:3264"
    ];
    
    const response = testResponses[Math.floor(Math.random() * testResponses.length)];
    const words = response.split(' ');
    
    for (const word of words) {
        if (!AppState.chat.isStreaming) break;
        
        await new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 100));
        window.handleStreamChunk(word + ' ');
    }
    
    setStreamingState(false);
}

// ============================================
// Запуск приложения
// ============================================
document.addEventListener('DOMContentLoaded', init);
