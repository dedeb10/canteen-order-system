<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useRouter } from 'vue-router'

const router = useRouter()

const form = reactive({
  loginName: '',
  password: '',
  confirmPassword: '',
})
const fieldErrors = reactive({
  loginName: '',
  password: '',
  confirmPassword: '',
})
const contractNoticeVisible = ref(false)

function validate(): boolean {
  fieldErrors.loginName = ''
  fieldErrors.password = ''
  fieldErrors.confirmPassword = ''

  const name = form.loginName.trim()
  if (!name) {
    fieldErrors.loginName = '请输入学号或学生登录名'
  } else if (name.length < 3 || name.length > 32) {
    fieldErrors.loginName = '登录名长度需在 3~32 位字符之间'
  } else if (!/^[A-Za-z0-9_.-]+$/.test(name)) {
    fieldErrors.loginName = '登录名仅支持字母、数字及 _ . -'
  }

  if (!form.password) {
    fieldErrors.password = '请设置登录密码'
  } else if (form.password.length < 6 || form.password.length > 64) {
    fieldErrors.password = '密码长度需在 6~64 位之间'
  }

  if (!form.confirmPassword) {
    fieldErrors.confirmPassword = '请再次输入登录密码'
  } else if (form.confirmPassword !== form.password) {
    fieldErrors.confirmPassword = '两次输入的密码不一致'
  }

  return !fieldErrors.loginName && !fieldErrors.password && !fieldErrors.confirmPassword
}

function handleSubmit() {
  if (!validate()) {
    contractNoticeVisible.value = false
    return
  }
  // OpenAPI v0.2.0 尚未开放公开注册接口（POST /auth/register），此处严禁自造后端路径，
  // 表单校验通过后向用户清晰说明当前账号由管理端 POST /admin/accounts 开通。
  contractNoticeVisible.value = true
}

function goLoginWithName() {
  router.push({
    path: '/student/login',
    query: form.loginName.trim() ? { loginName: form.loginName.trim() } : undefined,
  })
}
</script>

<template>
  <section class="register-page">
    <div class="auth-hero">
      <div class="hero-mark">注</div>
      <h1 class="hero-title">学生账号注册</h1>
      <p class="hero-sub">使用学号开通校园食堂预约自提账号</p>
    </div>

    <form class="card auth-form" novalidate @submit.prevent="handleSubmit">
      <div class="field-group">
        <label for="reg-login-name" class="field-label">学号 / 登录名</label>
        <input
          id="reg-login-name"
          v-model="form.loginName"
          type="text"
          autocomplete="username"
          placeholder="请输入 3~32 位学号或登录名"
          class="field-input"
          :class="{ invalid: Boolean(fieldErrors.loginName) }"
          @input="fieldErrors.loginName = ''"
        />
        <span v-if="fieldErrors.loginName" class="field-error">{{ fieldErrors.loginName }}</span>
      </div>

      <div class="field-group">
        <label for="reg-password" class="field-label">设置密码</label>
        <input
          id="reg-password"
          v-model="form.password"
          type="password"
          autocomplete="new-password"
          placeholder="请设置 6 位以上登录密码"
          class="field-input"
          :class="{ invalid: Boolean(fieldErrors.password) }"
          @input="fieldErrors.password = ''"
        />
        <span v-if="fieldErrors.password" class="field-error">{{ fieldErrors.password }}</span>
      </div>

      <div class="field-group">
        <label for="reg-confirm-password" class="field-label">确认密码</label>
        <input
          id="reg-confirm-password"
          v-model="form.confirmPassword"
          type="password"
          autocomplete="new-password"
          placeholder="请再次输入登录密码"
          class="field-input"
          :class="{ invalid: Boolean(fieldErrors.confirmPassword) }"
          @input="fieldErrors.confirmPassword = ''"
        />
        <span v-if="fieldErrors.confirmPassword" class="field-error">
          {{ fieldErrors.confirmPassword }}
        </span>
      </div>

      <button type="submit" class="submit-btn">提交注册申请</button>

      <div class="form-links">
        <router-link to="/student/login" class="text-link primary">已有账号？直接登录</router-link>
        <router-link to="/student" class="text-link">返回今日菜单</router-link>
      </div>
    </form>

    <div v-if="contractNoticeVisible" class="contract-card" role="status">
      <div class="contract-title">表单校验通过 · 当前版本账号开通说明</div>
      <p class="contract-desc">
        当前接口契约（OpenAPI v0.2.0）尚未开放公开自助注册接口（<code>POST /auth/register</code>），学生本地账号暂由平台管理员通过管理后台「账号与权限」统一开通。
      </p>
      <p class="contract-desc">
        若管理员已为您开通账号 <strong>{{ form.loginName.trim() }}</strong>，可直接前往登录。
      </p>
      <button type="button" class="go-login-btn" @click="goLoginWithName">
        使用该学号前往登录
      </button>
    </div>
  </section>
</template>

<style scoped>
.register-page {
  padding: 18px 14px 28px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.auth-hero {
  text-align: center;
  padding: 10px 8px 2px;
}

.hero-mark {
  width: 50px;
  height: 50px;
  margin: 0 auto 10px;
  border-radius: 16px;
  background: #1f1916;
  color: #ffffff;
  font-size: 22px;
  font-weight: 800;
  display: flex;
  align-items: center;
  justify-content: center;
}

.hero-title {
  margin: 0;
  font-size: 20px;
  font-weight: 800;
  color: #1f1916;
}

.hero-sub {
  margin: 6px 0 0;
  font-size: 12.5px;
  color: #7c726a;
}

.card {
  background: #ffffff;
  border: 1px solid #efe7dd;
  border-radius: 16px;
  padding: 18px 16px;
  box-shadow: 0 4px 14px rgba(31, 25, 22, 0.04);
}

.auth-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.field-label {
  font-size: 13px;
  font-weight: 700;
  color: #3d3530;
}

.field-input {
  width: 100%;
  height: 44px;
  border: 1.5px solid #e6ded3;
  border-radius: 11px;
  padding: 0 13px;
  font-size: 14px;
  color: #1f1916;
  background: #faf7f2;
  outline: none;
}

.field-input:focus {
  border-color: #e85d26;
  background: #ffffff;
}

.field-input.invalid {
  border-color: #dc2626;
  background: #fef2f2;
}

.field-error {
  font-size: 12px;
  color: #dc2626;
}

.submit-btn {
  height: 46px;
  border: none;
  border-radius: 999px;
  background: #e85d26;
  color: #ffffff;
  font-size: 15px;
  font-weight: 700;
  cursor: pointer;
}

.form-links {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding-top: 2px;
}

.text-link {
  font-size: 13px;
  color: #7c726a;
  font-weight: 600;
}

.text-link.primary {
  color: #e85d26;
}

.contract-card {
  background: #fff7ed;
  border: 1px solid #fed7aa;
  border-radius: 14px;
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.contract-title {
  font-size: 13.5px;
  font-weight: 800;
  color: #9a3412;
}

.contract-desc {
  margin: 0;
  font-size: 12.5px;
  color: #7c2d12;
  line-height: 1.55;
}

.contract-desc code {
  background: rgba(255, 255, 255, 0.7);
  padding: 1px 5px;
  border-radius: 4px;
  font-size: 11.5px;
}

.go-login-btn {
  margin-top: 4px;
  height: 40px;
  border: none;
  border-radius: 10px;
  background: #1f1916;
  color: #ffffff;
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
}
</style>
