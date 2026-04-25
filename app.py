"""
FreeQwen Client - Минималистичное десктопное приложение для работы с FreeQwenApi
Зависимости: pip install pywebview httpx
Python: 3.12.1+
"""

import asyncio
import json
import logging
from typing import Optional, Dict, Any, List
from dataclasses import dataclass

import webview
import httpx

# Настройка логирования
logging.basicConfig(
    level=logging.DEBUG,
    format='[%(asctime)s] [%(levelname)s] %(message)s',
    datefmt='%H:%M:%S'
)
logger = logging.getLogger(__name__)


@dataclass
class ChatContext:
    """Контекст текущего чата"""
    chat_id: Optional[str] = None
    parent_id: Optional[str] = None


class ApiBridge:
    """Мост между JavaScript и Python API"""
    
    def __init__(self):
        self.base_url: str = "http://localhost:3264/api"
        self.api_key: Optional[str] = None
        self.client: Optional[httpx.AsyncClient] = None
        self.current_task: Optional[asyncio.Task] = None
        self.chat_context: ChatContext = ChatContext()
        self._connection_tested: bool = False
        
    async def _get_client(self) -> httpx.AsyncClient:
        """Получить или создать HTTP клиент"""
        if self.client is None or self.client.is_closed:
            self.client = httpx.AsyncClient(
                timeout=httpx.Timeout(30.0, connect=10.0),
                headers={
                    "Content-Type": "application/json",
                    **( {"Authorization": f"Bearer {self.api_key}"} if self.api_key else {} )
                }
            )
        return self.client
    
    async def get_models(self) -> Dict[str, Any]:
        """Получить список доступных моделей"""
        try:
            client = await self._get_client()
            url = f"{self.base_url}/models"
            logger.debug(f"[DEBUG] Запрос моделей: {url}")
            
            response = await client.get(url)
            response.raise_for_status()
            
            data = response.json()
            logger.debug(f"[DEBUG] Получено моделей: {len(data.get('data', []))}")
            
            return {
                "success": True,
                "models": data.get("data", [])
            }
        except httpx.ConnectError as e:
            logger.error(f"[DEBUG] Ошибка подключения: {e}")
            return {"success": False, "error": "Не удалось подключиться к серверу. Проверьте URL."}
        except httpx.TimeoutException as e:
            logger.error(f"[DEBUG] Таймаут запроса: {e}")
            return {"success": False, "error": "Превышено время ожидания ответа."}
        except Exception as e:
            logger.error(f"[DEBUG] Неожиданная ошибка: {e}")
            return {"success": False, "error": f"Ошибка: {str(e)}"}
    
    async def send_message_stream(
        self, 
        message: str, 
        model: str, 
        history: List[Dict[str, str]],
        image_data: Optional[str] = None
    ) -> None:
        """Отправить сообщение с потоковой передачей ответа"""
        try:
            client = await self._get_client()
            url = f"{self.base_url}/chat/completions"
            
            # Формирование сообщений с учетом изображений
            messages = []
            for msg in history:
                if msg["role"] == "user" and image_data and len([m for m in history if m["role"] == "user"]) == 1:
                    # Первое сообщение пользователя с изображением
                    messages.append({
                        "role": "user",
                        "content": [
                            {"type": "text", "text": msg["content"]},
                            {"type": "image_url", "image_url": {"url": image_data}}
                        ]
                    })
                else:
                    messages.append({"role": msg["role"], "content": msg["content"]})
            
            payload = {
                "model": model,
                "messages": messages,
                "stream": True
            }
            
            # Добавление контекста чата если есть
            if self.chat_context.chat_id:
                payload["chat_id"] = self.chat_context.chat_id
            if self.chat_context.parent_id:
                payload["parent_id"] = self.chat_context.parent_id
            
            logger.debug(f"[DEBUG] Отправка сообщения модели: {model}")
            
            # Создание асинхронной задачи для стриминга
            self.current_task = asyncio.create_task(
                self._stream_response(client, url, payload)
            )
            
            await self.current_task
            
        except asyncio.CancelledError:
            logger.debug("[DEBUG] Стриминг отменен пользователем")
            raise
        except httpx.ConnectError as e:
            logger.error(f"[DEBUG] Ошибка подключения при отправке: {e}")
            await self._send_error_event("Не удалось подключиться к серверу.")
        except httpx.TimeoutException as e:
            logger.error(f"[DEBUG] Таймаут при отправке: {e}")
            await self._send_error_event("Превышено время ожидания ответа.")
        except Exception as e:
            logger.error(f"[DEBUG] Ошибка при отправке сообщения: {e}")
            await self._send_error_event(f"Ошибка: {str(e)}")
    
    async def _stream_response(
        self, 
        client: httpx.AsyncClient, 
        url: str, 
        payload: Dict[str, Any]
    ) -> None:
        """Обработка потокового ответа"""
        try:
            async with client.stream("POST", url, json=payload) as response:
                response.raise_for_status()
                
                async for line in response.aiter_lines():
                    if not line.strip():
                        continue
                    
                    # Пропуск префикса "data: "
                    if line.startswith("data: "):
                        line = line[6:]
                    
                    # Проверка на конец потока
                    if line.strip() == "[DONE]":
                        break
                    
                    try:
                        chunk = json.loads(line)
                        
                        # Извлечение context из первого чанка
                        if chunk.get("context") and not self.chat_context.chat_id:
                            ctx = chunk["context"]
                            self.chat_context.chat_id = ctx.get("chat_id")
                            self.chat_context.parent_id = ctx.get("parent_id")
                            logger.debug(f"[DEBUG] Контекст чата: {self.chat_context}")
                        
                        # Извлечение контента
                        choices = chunk.get("choices", [])
                        if choices and choices[0].get("delta"):
                            delta = choices[0]["delta"]
                            content = delta.get("content", "")
                            
                            if content:
                                # Отправка контента в JavaScript
                                try:
                                    window = webview.active_window()
                                    if window:
                                        window.evaluate_js(
                                            f"window.handleStreamChunk({json.dumps(content)})"
                                        )
                                except Exception as e:
                                    logger.error(f"[DEBUG] Ошибка отправки чанка: {e}")
                    
                    except json.JSONDecodeError as e:
                        logger.warning(f"[DEBUG] Неверный JSON в чанке: {e}")
                        continue
                        
        except httpx.HTTPStatusError as e:
            logger.error(f"[DEBUG] HTTP ошибка: {e}")
            await self._send_error_event(f"HTTP ошибка: {e.response.status_code}")
        except Exception as e:
            logger.error(f"[DEBUG] Ошибка стриминга: {e}")
            await self._send_error_event(f"Ошибка потока: {str(e)}")
    
    async def _send_error_event(self, error_message: str) -> None:
        """Отправка события ошибки в JavaScript"""
        try:
            window = webview.active_window()
            if window:
                window.evaluate_js(
                    f"window.handleStreamError({json.dumps(error_message)})"
                )
        except Exception as e:
            logger.error(f"[DEBUG] Ошибка отправки события ошибки: {e}")
    
    def abort_stream(self) -> None:
        """Прерывание текущего стриминга"""
        if self.current_task and not self.current_task.done():
            logger.debug("[DEBUG] Прерывание стриминга")
            self.current_task.cancel()
            self.current_task = None
    
    def set_settings(self, base_url: str, api_key: str) -> Dict[str, bool]:
        """Установка настроек подключения"""
        try:
            self.base_url = base_url.rstrip("/")
            self.api_key = api_key if api_key else None
            
            # Закрытие старого клиента для применения новых настроек
            if self.client and not self.client.is_closed:
                asyncio.create_task(self.client.aclose())
                self.client = None
            
            logger.debug(f"[DEBUG] Настройки обновлены: URL={self.base_url}, Key={'***' if api_key else 'None'}")
            return {"success": True}
        except Exception as e:
            logger.error(f"[DEBUG] Ошибка сохранения настроек: {e}")
            return {"success": False, "error": str(e)}
    
    def new_chat(self) -> Dict[str, bool]:
        """Сброс контекста чата"""
        self.chat_context = ChatContext()
        logger.debug("[DEBUG] Контекст чата сброшен")
        return {"success": True}


def create_window() -> None:
    """Создание и запуск окна приложения"""
    api_bridge = ApiBridge()
    
    # Регистрация методов API
    webview.api = api_bridge
    
    # Создание окна
    window = webview.create_window(
        title="FreeQwen Client",
        url="index.html",
        width=1100,
        height=800,
        min_size=(800, 600),
        resizable=True,
        fullscreen=False,
        frameless=False,
        easy_drag=False,
        focus=True,
        minimized=False,
        maximized=False,
        on_top=False,
        confirm_close=False,
        background_color="#0D0D0D"
    )
    
    # Запуск приложения
    webview.start(
        func=lambda: None,
        debug=False,
        storage_path=None
    )


if __name__ == "__main__":
    try:
        logger.info("[DEBUG] Запуск FreeQwen Client")
        create_window()
    except KeyboardInterrupt:
        logger.info("[DEBUG] Приложение завершено пользователем")
    except Exception as e:
        logger.error(f"[DEBUG] Критическая ошибка: {e}")
        raise
