'use client';

export default function AdminSettings() {
  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-8 border-b border-gray-200 pb-6">
        <h1 className="text-2xl font-medium tracking-tight text-gray-900">Settings</h1>
        <p className="text-sm text-gray-500 mt-2">
          관리자 인증은 Firebase Authentication과 관리자 권한으로 관리됩니다.
        </p>
      </div>

      <div className="bg-white border border-gray-200 rounded-lg p-6 shadow-sm">
        <h2 className="text-lg font-medium text-gray-900 mb-3">Firebase Authentication</h2>
        <p className="text-sm leading-6 text-gray-600">
          이 화면에서는 평문 관리자 비밀번호를 저장하거나 변경하지 않습니다.
          계정 비밀번호와 재설정은 승인된 Firebase Authentication 관리 절차를 사용하세요.
        </p>
      </div>
    </div>
  );
}
