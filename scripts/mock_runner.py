# 占位执行脚本：接收 <用例yaml> <结果输出路径> <ip> <username> <password> <ssh_port>
# 真实脚本替换方法：保持相同命令行参数签名，并在 server/src/index.ts 中修改 RUNNER_PATH
import sys, json, time, random
from pathlib import Path


def main():
    if len(sys.argv) != 7:
        print("usage: mock_runner.py <case.yaml> <result.json> <ip> <username> <password> <ssh_port>", file=sys.stderr)
        sys.exit(2)

    case_path, result_path, ip, username, password, ssh_port = sys.argv[1:7]
    case_file = Path(case_path)

    checks = []
    for i in range(random.randint(3, 6)):
        time.sleep(random.uniform(0.5, 1.5))
        ok = random.random() > 0.2
        checks.append({
            "name": f"check_{i+1}",
            "target": case_file.name,
            "passed": ok,
            "detail": f"simulated assertion {i+1} on {username}@{ip}:{ssh_port}",
        })

    passed = sum(1 for c in checks if c["passed"])
    result = {
        "summary": {
            "total": len(checks),
            "passed": passed,
            "failed": len(checks) - passed,
            "duration_seconds": 0,
            "case": case_file.name,
            "target": {"ip": ip, "username": username, "ssh_port": int(ssh_port)},
        },
        "checks": checks,
    }
    Path(result_path).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"executed {case_file.name} on {username}@{ip}:{ssh_port}: {passed}/{len(checks)} passed")
    sys.exit(0 if passed == len(checks) else 1)


if __name__ == "__main__":
    main()
