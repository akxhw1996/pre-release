# 占位执行脚本：接收 <用例yaml> <配置yaml> <结果输出路径>
# 真实脚本替换方法：保持相同命令行参数签名，并在 server/src/index.ts 中修改 RUNNER_PATH
import sys, json, time, random
from pathlib import Path


def main():
    if len(sys.argv) != 4:
        print("usage: fake_runner.py <case.yaml> <config.yaml> <result.json>", file=sys.stderr)
        sys.exit(2)

    case_path, config_path, result_path = sys.argv[1:4]
    case_file, config_file = Path(case_path), Path(config_path)

    checks = []
    for i in range(random.randint(3, 6)):
        time.sleep(random.uniform(1.5, 4))
        ok = random.random() > 0.2
        checks.append({
            "name": f"check_{i+1}",
            "target": case_file.name,
            "passed": ok,
            "detail": f"simulated assertion {i+1} against config {config_file.name}",
        })

    passed = sum(1 for c in checks if c["passed"])
    result = {
        "summary": {
            "total": len(checks),
            "passed": passed,
            "failed": len(checks) - passed,
            "duration_seconds": round(sum(c.get("elapsed", 0) for c in checks), 2),
            "case": case_file.name,
            "config": config_file.name,
        },
        "checks": checks,
    }
    Path(result_path).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"executed {case_file.name} with {config_file.name}: {passed}/{len(checks)} passed")
    sys.exit(0 if passed == len(checks) else 1)


if __name__ == "__main__":
    main()
