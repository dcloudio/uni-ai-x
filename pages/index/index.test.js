// uni-app 自动化测试 https://uniapp.dcloud.net.cn/worktile/auto/hbuilderx-extension/
jest.setTimeout(60000)

const homePath = '/uni_modules/uni-ai-x/pages/index/index'
const settingsPath = '/uni_modules/uni-ai-x/pages/settings/settings'
const demoPrompt = '生成完整的 Markdown 测试文档'
const platform = process.env.uniTestPlatformInfo.toLowerCase()
const isHarmony = platform.startsWith('harmony')
const hasNavNewChat = !platform.startsWith('mp-weixin')

describe('UNI-AI-X', () => {
	let page

	async function waitForPage(path) {
		await page.waitFor(async () => (await program.currentPage()).path === path.slice(1))
		page = await program.currentPage()
		expect(page.path).toBe(path.slice(1))
	}

	async function element(selector) {
		await page.waitFor(selector, 5000)
		const el = await page.$(selector)
		expect(el).toBeTruthy()
		return el
	}

	async function tap(selector) {
		await (await element(selector)).tap()
	}

	async function expectText(selector, text) {
		expect(await (await element(selector)).text()).toBe(text)
	}

	async function composerCenterY() {
		const { y, height } = await page.callMethod('getComposerInputState')
		expect(height).toBeGreaterThan(0)
		return Math.round(y + height / 2)
	}

	async function setDraft(input, value) {
		// 鸿蒙键盘驱动无法用空字符串清空，也不能可靠地传入换行。
		if (isHarmony) await page.callMethod('setComposerDraft', value)
		else await input.input(value)
	}

	async function draftValue(input) {
		return isHarmony ? (await page.callMethod('getComposerInputState')).draft : input.value()
	}

	async function waitForClosedMenu() {
		await page.waitFor(async () => !(await page.$('.uni-ai-menu-mask')))
		expect(await page.$('.uni-ai-page-showMenu')).toBeFalsy()
	}

	async function openMenu() {
		await tap('.chat-nav-action')
		await element('.uni-ai-menu-mask')
		expect(await page.$('.uni-ai-page-showMenu')).toBeTruthy()
	}

	async function expectNewChat() {
		await expectText('.chat-box-welcome-title', '嗨！我是 UNI-AI')
		await expectText('.chat-nav-title', '新对话')
		expect(await page.$('.chat-box-msg-list')).toBeFalsy()
	}

	async function startChatFromNav() {
		const nav = await element('.chat-nav')
		const button = await nav.$('.add-chat')
		expect(button).toBeTruthy()
		await button.tap()
	}

	beforeAll(async () => {
		page = await program.reLaunch(homePath)
		await element('.chat-nav-title')
		if (hasNavNewChat && await page.$('.chat-box-msg-list')) {
			await startChatFromNav()
		}
	})

	describe('首页', () => {
		it('显示新对话标题、欢迎语和 Markdown 示例入口', async () => {
			await expectNewChat()
			await expectText('.chat-box-welcome-text', '问答、编程、翻译与创作。')
			await expectText('.chat-box-welcome-demo-btn-text', '体验完整Markdown示例')
			expect(await program.screenshot({ fullPage: true })).toSaveImageSnapshot()
		})

		it('显示输入框、工具栏和生成内容提示', async () => {
			const input = await element('#chat-input-textarea')
			expect(['发消息', '发消息或按住说话']).toContain(await input.attribute('placeholder'))
			await element('.chat-input-toolbar')
			await element('.composer-actions')
			await expectText('.composer-footer-text', '内容由 AI 生成，请仔细甄别')
		})

		it('输入文字后可发送，清空后隐藏发送按钮', async () => {
			const input = await element('#chat-input-textarea')
			try {
				if (isHarmony) {
					const { windowWidth } = await program.callUniMethod('getWindowInfo')
					const x = Math.round(windowWidth / 2)
					await program.device.tap(x, await composerCenterY())
					await page.waitFor(650)
					await program.device.keyboard.input('测试消息', { x, y: await composerCenterY() })
				} else {
					await input.input('测试消息')
				}
				await element('.input-tool-bar-send-active')
				expect(await draftValue(input)).toBe('测试消息')
			} finally {
				await setDraft(input, '')
				if (isHarmony) await program.callUniMethod('hideKeyboard')
			}
			await page.waitFor(async () => !(await page.$('.input-tool-bar-send')), 5000)
			expect(await draftValue(input)).toBe('')
		})

		it('全屏输入和收起时保留多行草稿', async () => {
			const input = await element('#chat-input-textarea')
			const draft = '第一行\n第二行\n第三行'
			await setDraft(input, draft)
			try {
				await tap('.chat-input-fullscreen-btn')
				await element('.chat-input-textarea-expanded')
				expect(await draftValue(input)).toBe(draft)
				await tap('.chat-input-fullscreen-btn')
				await page.waitFor(async () => !(await page.$('.chat-input-textarea-expanded')))
				expect(await draftValue(input)).toBe(draft)
			} finally {
				await setDraft(input, '')
			}
		})
	})

	describe('对话', () => {
		// 使用本地示例生成一轮完整对话，后续从历史列表重新打开这一轮。
		beforeAll(async () => {
			await tap('.chat-box-welcome-demo-btn')
			await element('.chat-box-msg-list')
			await page.waitFor(async () => !(await page.$('.input-tool-bar-stop')), 30000)
		})

		it('展示 Markdown 回复和回答工具栏', async () => {
			expect(await page.$('.chat-box-welcome-msg-box')).toBeFalsy()
			await page.waitFor(async () => !!(
				await page.$('.uni-ai-md-rich-text') || await page.$('.uni-ai-md-html-block')
			), 5000)
			await element('.uni-ai-tool-bar-retry')
			expect(await page.$('.msg-root-error-msg')).toBeFalsy()
			expect(await page.$('.input-tool-bar-stop')).toBeFalsy()
			expect(await program.screenshot()).toSaveImageSnapshot()
		})

		if (hasNavNewChat) {
			it('通过导航栏开启新对话', async () => {
				await startChatFromNav()
				await expectNewChat()
			})
		}

		it('从历史对话打开示例并通过抽屉开启新对话', async () => {
			await openMenu()
			const rows = await page.$$('.menu-box-chat-item')
			const titles = []
			for (const row of rows) {
				const title = await row.$('.menu-box-chat-item-title')
				titles.push(await title.text())
			}
			expect(titles).toContain(demoPrompt)
			await rows[titles.indexOf(demoPrompt)].tap()
			await waitForClosedMenu()
			await expectText('.chat-nav-title', demoPrompt)
			await element('.chat-box-msg-list')
			await openMenu()
			await expectText('.add-chat-box-text', '开启新对话')
			await tap('.add-chat-box')
			await waitForClosedMenu()
			await expectNewChat()
		})
	})

	describe('侧边栏与设置', () => {
		it('打开历史对话并点击遮罩关闭侧边栏', async () => {
			await openMenu()
			await expectText('.menu-box-title', 'UNI-AI 助手')
			await expectText('.menu-box-nav', '历史对话')
			await expectText('.menu-box-chat-item-title-active', '新对话')
			await element('.menu-box-btn-group')
			expect(await program.screenshot()).toSaveImageSnapshot()
			await tap('.uni-ai-menu-mask')
			await waitForClosedMenu()
		})

		it('进入设置页切换模型并恢复原选择', async () => {
			await openMenu()
			await tap('.menu-box-btn-group')
			await waitForPage(settingsPath)
			await expectText('.uni-im-setting-title', '设置')
			const items = await page.$$('.uni-im-setting-item')
			let modelItem
			for (const item of items) {
				const label = await item.$('.uni-im-setting-label')
				if (await label.text() === '大语言模型') {
					modelItem = item
					break
				}
			}
			expect(modelItem).toBeTruthy()
			const value = await modelItem.$('.uni-im-setting-value')
			const original = await value.text()
			await modelItem.tap()
			await expectText('.model-picker-title', '选择 AI 模型')
			const models = await page.$$('.model-picker-card')
			const names = []
			for (const model of models) {
				names.push(await (await model.$('.model-picker-name')).text())
			}
			expect(names).toContain(original)
			const next = names.findIndex(name => name !== original)
			expect(next).toBeGreaterThanOrEqual(0)
			expect(await program.screenshot()).toSaveImageSnapshot()
			try {
				await models[next].tap()
				await page.waitFor(async () => !(await page.$('.model-picker-title')))
				expect(await value.text()).toBe(names[next])
			} finally {
				await modelItem.tap()
				await element('.model-picker-title')
				const options = await page.$$('.model-picker-card')
				await options[names.indexOf(original)].tap()
				await page.waitFor(async () => !(await page.$('.model-picker-title')))
				expect(await value.text()).toBe(original)
			}
			await tap('.uni-im-setting-back-slot')
			await waitForPage(homePath)
			await waitForClosedMenu()
		})
	})
})
