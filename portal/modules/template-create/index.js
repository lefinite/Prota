export function requestTemplateCreation(trigger, initial = null) {
    return new Promise(resolve => {
        const dialog = document.createElement('dialog');
        dialog.className = 'pui-dialog tc-dialog';
        dialog.setAttribute('aria-labelledby', 'tc-title');
        dialog.innerHTML = `<form>
            <header class="pui-dialog__header"><h2 class="pui-dialog__title" id="tc-title">创建模板</h2><button type="button" class="pui-icon-button" data-close aria-label="关闭">×</button></header>
            <div class="pui-dialog__body tc-fields">
                <label class="pui-field"><span class="pui-field__label">模板名称</span><input class="pui-input" name="name" maxlength="60" required placeholder="例如：悦读产品规范"></label>
                <div class="pui-field"><div class="tc-upload-heading"><span class="pui-field__label" id="tc-images-label">产品截图</span><span class="pui-field__hint" data-count aria-live="polite">0 / 9</span></div>
                    <input name="images" type="file" accept="image/png,image/jpeg,image/webp" aria-labelledby="tc-images-label" multiple hidden>
                    <button type="button" class="tc-dropzone" data-upload aria-describedby="tc-upload-hint">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4"/></svg>
                        <span data-upload-label>拖入产品截图，或点击选择</span>
                        <span class="pui-field__hint" id="tc-upload-hint">最多 9 张 · PNG / JPG / WebP · 每张不超过 8 MB</span>
                    </button>
                </div>
                <div class="tc-images"></div>
                <label class="pui-field"><span class="pui-field__label">适用端</span><select class="pui-select" name="device"><option value="mobile">移动端</option><option value="web">Web 端</option></select></label>
                <label class="pui-field"><span class="pui-field__label">补充要求（选填）</span><textarea class="pui-textarea" name="notes" rows="3" maxlength="2000" placeholder="希望保留的品牌特征、示例页面内容"></textarea></label>
                <p class="pui-status pui-status--error" role="alert" hidden></p>
            </div>
            <footer class="pui-dialog__actions"><button type="button" class="pui-button pui-button--secondary" data-close>取消</button><button class="pui-button pui-button--primary" type="submit" disabled>在 Agent 中生成</button></footer>
        </form>`;
        const form = dialog.querySelector('form');
        const input = form.elements.images;
        const submit = form.querySelector('[type=submit]');
        const error = form.querySelector('[role=alert]');
        let files = [...(initial?.files || [])], urls = [];
        if (initial) { form.elements.name.value = initial.name; form.elements.device.value = initial.targetDevice; form.elements.notes.value = initial.notes; }
        form.querySelector("[data-upload]").onclick = () => input.click();
        const zone = form.querySelector('[data-upload]');
        const render = () => {
            urls.forEach(URL.revokeObjectURL); urls = [];
            const list = dialog.querySelector('.tc-images'); list.replaceChildren();
            files.forEach((file, index) => {
                const item = document.createElement('div'); item.className = 'tc-image';
                const img = document.createElement('img'); img.src = URL.createObjectURL(file); urls.push(img.src); img.alt = file.name;
                const button = document.createElement('button'); button.type = 'button'; button.className = 'pui-icon-button'; button.textContent = '×'; button.setAttribute('aria-label', `移除 ${file.name}`);
                button.onclick = () => { files.splice(index, 1); render(); };
                const name = document.createElement('span'); name.className = 'tc-image-name'; name.textContent = file.name; name.title = file.name;
                item.append(img, button, name); list.append(item);
            });
            submit.disabled = !files.length;
            form.querySelector('[data-count]').textContent = `${files.length} / 9`;
            zone.querySelector('[data-upload-label]').textContent = files.length === 9 ? '已添加 9 张，可移除后替换' : files.length ? '继续拖入或点击添加' : '拖入产品截图，或点击选择';
        };
        const addFiles = incoming => {
            const messages = [];
            for (const file of incoming) {
                if (!['image/png','image/jpeg','image/webp'].includes(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
                    messages.push(`${file.name}：请选择不超过 8 MB 的 PNG、JPG 或 WebP 图片。`);
                    continue;
                }
                if (files.some(f => f.name === file.name && f.size === file.size && f.lastModified === file.lastModified)) continue;
                if (files.length >= 9) { messages.push('最多添加 9 张图片，请移除后再添加。'); break; }
                files.push(file);
            }
            error.textContent = messages.join(' '); error.hidden = !messages.length;
            render();
        };
        input.onchange = () => { addFiles(Array.from(input.files)); input.value = ''; };
        let dragDepth = 0;
        dialog.addEventListener('dragover', event => event.preventDefault());
        dialog.addEventListener('drop', event => event.preventDefault());
        zone.addEventListener('dragenter', event => { event.preventDefault(); dragDepth++; zone.classList.add('is-dragging'); });
        zone.addEventListener('dragover', event => { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; });
        zone.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; zone.classList.remove('is-dragging'); } });
        zone.addEventListener('drop', event => {
            event.preventDefault(); dragDepth = 0; zone.classList.remove('is-dragging');
            addFiles(Array.from(event.dataTransfer?.files || []));
        });
        let result = null;
        form.onsubmit = event => {
            event.preventDefault();
            if (!files.length || !form.elements.name.value.trim()) return;
            result = { name: form.elements.name.value.trim(), targetDevice: form.elements.device.value, notes: form.elements.notes.value.trim(), files };
            dialog.close();
        };
        dialog.querySelectorAll('[data-close]').forEach(button => button.onclick = () => dialog.close());
        dialog.addEventListener('close', () => { urls.forEach(URL.revokeObjectURL); dialog.remove(); trigger?.focus(); resolve(result); }, { once: true });
        render(); document.body.append(dialog); dialog.showModal(); form.elements.name.focus();
    });
}
